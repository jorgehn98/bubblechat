import { and, eq, getTableColumns, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { record, type AuditActor } from "@/platform/audit";
import { bytesSource, type CsvRow, type CsvSource } from "@/platform/csv";
import { getDb, safeErrorCode, type Executor } from "@/platform/db";
import { record as recordEvent } from "@/platform/events";
import { actorOf, ConflictError, InvalidInputError, isUuid, NotFoundError, parseInput, type ClientCredential, type Scope } from "@/platform/domain";

import { setupDiff, refIndexOf, type DiffSetup } from "./internal/diff";
import { importFileSchema, openFile, resolveOptions, type OpenedFile } from "./internal/file";
import { needsRoles, proposedRolesOf } from "./internal/roles";
import { CATALOGUE_LIMITS, WRITE_BATCH } from "./internal/limits";
import { analyzeStaged, applyStaged, diffStaged, isListCursor, listStaged, markDuplicates, reclassify, stageRows, type StagedDiff } from "./internal/staging";
import {
  countRows,
  ensureCatalogue,
  lockBot,
  readCatalogueRecord,
  rewriteRows,
  touchCatalogue,
  visibleOwner,
  visibleOwnerOf,
  type CatalogueRecord,
} from "./internal/store";
import {
  ImportFileError,
  type ImportCounts,
  type ImportLineErrorCode,
  type ImportListKind,
  type ImportListPage,
  type ImportOptions,
  type ImportPreview,
} from "./internal/types";
import { catImportRows, catImports, type StoredFile } from "./schema";

const subject = (botId: string, clientId: string) => ({ type: "catalogue", id: botId, clientId });

/** What the preview holds besides what the import row keeps in columns. */
type StoredPreview = Pick<
  ImportPreview,
  | "refColumnLocked"
  | "counts"
  | "ignoredLines"
  | "newColumns"
  | "missingColumns"
  | "currentRows"
  | "largeDelete"
  | "errors"
  | "errorCount"
  | "shortLines"
  | "shortLineCount"
  | "sample"
  | "exceedsSizeLimit"
  | "proposedRoles"
>;

type ImportRow = typeof catImports.$inferSelect & { expired: boolean };

// "Expired" is decided by the database's clock, the one that set expires_at.
const importColumns = { ...getTableColumns(catImports), expired: sql<boolean>`${catImports.expiresAt} <= now()` };

/** The prepared or applied import with this id, when it belongs to the bot. A staging one is nobody's yet. */
async function readImportRow(db: Executor, botId: string, importId: string): Promise<ImportRow | null> {
  const [row] = await db
    .select(importColumns)
    .from(catImports)
    .where(and(eq(catImports.id, importId), eq(catImports.botId, botId), ne(catImports.status, "staging")));
  return row ?? null;
}

/** The preview as readers see it: staleness is decided now, from the clock of the database and the catalogue's version. */
function toPreview(row: ImportRow, version: number): ImportPreview {
  const stored = row.preview as unknown as StoredPreview;
  const stale = row.status === "applied" ? null : row.expired ? "expired" : version !== row.baseVersion ? "changed" : null;
  return {
    importId: row.id,
    botId: row.botId,
    status: row.status as "prepared" | "applied",
    stale,
    file: row.file,
    fileColumns: row.headers,
    options: row.options,
    ...stored,
    // A preview stored by 1.0.5 has no proposal.
    proposedRoles: stored.proposedRoles ?? null,
    result: row.result
      ? { counts: row.result.counts, durationMs: row.result.durationMs, appliedAt: new Date(row.result.appliedAt) }
      : null,
  };
}

function previewOf(diff: StagedDiff, locked: boolean, setup: DiffSetup): StoredPreview {
  return {
    refColumnLocked: locked,
    counts: diff.counts,
    ignoredLines: diff.ignoredLines,
    newColumns: setup.newColumns,
    missingColumns: setup.missingColumns,
    currentRows: diff.currentRows,
    largeDelete: diff.largeDelete,
    errors: diff.errors,
    errorCount: diff.errorCount,
    shortLines: diff.shortLines,
    shortLineCount: diff.shortLineCount,
    sample: { columns: [...setup.headers], rows: diff.sample },
    exceedsSizeLimit: diff.exceedsSizeLimit,
    proposedRoles: setup.proposesRoles ? proposedRolesOf(setup.columns, setup.refKey) : null,
  };
}

/**
 * The staged lines of an import against the catalogue as it is now, under the bot's lock: every page of them
 * is compared and what each will do is recorded (CAT-D17). Another reference column (an empty catalogue may
 * change it) re-reads the references first.
 */
async function planStaged(tx: Executor, row: { id: string; botId: string; headers: string[]; refIndex: number }, catalogue: CatalogueRecord, options: ImportOptions) {
  const setup = setupDiff(catalogue.columns, row.headers, options);
  // A catalogue keeps adding columns across imports; the file's own limit is checked when reading it. Before the diff, which is the slow part.
  if (setup.columns.length > CATALOGUE_LIMITS.maxColumns) throw new ImportFileError("too_many_columns", 0);
  if (setup.refIndex !== row.refIndex) {
    await reclassify(tx, row.id, setup.refIndex, row.headers.length);
    await tx.update(catImports).set({ refIndex: setup.refIndex }).where(eq(catImports.id, row.id));
  }
  await markDuplicates(tx, row.id);
  const diff = await diffStaged(tx, { importId: row.id, botId: row.botId, setup });
  return { setup, diff };
}

const fileSchema = z.strictObject({
  botId: z.string().max(128),
  file: importFileSchema,
  options: z.unknown().optional(),
});

/** Writes the records of the file to the staging table in batches, as they are parsed. Returns how many lines there are. */
async function stageFile(db: Executor, importId: string, opened: OpenedFile, refIndex: number): Promise<number> {
  const headerCount = opened.headers.length;
  let lines = 0;
  let batch: CsvRow[] = [];
  for await (const piece of opened.rows) {
    for (const row of piece) {
      batch.push(row);
      if (batch.length >= WRITE_BATCH) {
        await stageRows(db, importId, batch, refIndex, headerCount);
        lines += batch.length;
        batch = [];
      }
    }
  }
  if (batch.length > 0) {
    await stageRows(db, importId, batch, refIndex, headerCount);
    lines += batch.length;
  }
  return lines;
}

/** Shared preview implementation for a caller that already checked the bot belongs to the client. */
type PreviewInput = {
  botId: string;
  file: z.output<typeof importFileSchema>;
  options?: unknown;
};

/**
 * The shared preview: stages the file's lines, diffs them with paged queries and leaves the bot's one prepared
 * import. The panel rebases a preview onto the catalogue as it is when the diff runs; `staleIfChanged` (the
 * ingest API) refuses with `stale_import` when the catalogue version moved since staging began (CAT-D20).
 */
async function previewImportOwned(clientId: string, input: PreviewInput, { staleIfChanged = false }: { staleIfChanged?: boolean } = {}): Promise<ImportPreview> {
  const { botId, file, options } = parseInput(fileSchema, input);
  const opened = await openFile(file.name, file.source ?? bytesSource(file.bytes as Uint8Array));
  const db = getDb();
  const importId = crypto.randomUUID();
  try {
    const staged = await db.transaction(async (tx) => {
      await lockBot(tx, botId);
      const catalogue = await ensureCatalogue(tx, botId, clientId);
      const resolved = resolveOptions({ columns: catalogue.columns, refKey: catalogue.refKey, rowCount: await countRows(tx, botId) }, opened.headers, options);
      const refIndex = refIndexOf(opened.headers, catalogue.columns, resolved.options.refColumn);
      const stored = { name: opened.name, encoding: opened.encoding, delimiter: opened.delimiter, lines: 0, columns: opened.headers.length } satisfies StoredFile;
      await tx.insert(catImports).values({
        id: importId,
        botId,
        file: stored,
        headers: opened.headers,
        options: resolved.options,
        refIndex,
        preview: {},
        baseVersion: catalogue.version,
        status: "staging",
        createdAt: sql`now()`,
        expiresAt: sql`now() + interval '1 hour'`,
      });
      return refIndex;
    });
    const lines = await stageFile(db, importId, opened, staged);
    // Outside the transactions that hold the bot's lock: it takes a lock on the table that another import's ANALYZE waits for.
    await analyzeStaged(db);
    return await db.transaction(async (tx) => {
      await lockBot(tx, botId);
      const [staging] = await tx.select().from(catImports).where(and(eq(catImports.id, importId), eq(catImports.status, "staging"))).for("update");
      // Swept (it cannot be, within the hour) or the bot's catalogue went away.
      if (!staging) throw new ConflictError("import_expired");
      const catalogue = await ensureCatalogue(tx, botId, clientId);
      // The ingest API refuses a catalogue edited while the file was being staged; the panel rebases the preview.
      if (staleIfChanged && catalogue.version !== staging.baseVersion) throw new ConflictError("stale_import");
      const resolved = resolveOptions({ columns: catalogue.columns, refKey: catalogue.refKey, rowCount: await countRows(tx, botId) }, opened.headers, options);
      const { setup, diff } = await planStaged(tx, staging, catalogue, resolved.options);
      // The one prepared import of the bot is this one; the cascade takes the staged lines of the one it replaces.
      await tx.delete(catImports).where(and(eq(catImports.botId, botId), ne(catImports.id, importId), ne(catImports.status, "staging")));
      await tx
        .update(catImports)
        .set({
          status: "prepared",
          file: { ...staging.file, lines },
          options: resolved.options,
          preview: previewOf(diff, resolved.locked, setup),
          baseVersion: catalogue.version,
          expiresAt: sql`now() + interval '1 hour'`,
        })
        .where(eq(catImports.id, importId));
      const stored = await readImportRow(tx, botId, importId);
      if (!stored) throw new Error("import missing after update");
      return toPreview(stored, catalogue.version);
    });
  } catch (error) {
    // Nothing of a refused or failed upload stays; the previous prepared import is untouched.
    await db.delete(catImports).where(and(eq(catImports.id, importId), eq(catImports.status, "staging"))).catch(() => {});
    throw error;
  }
}

/**
 * Reads the file as a stream, stages its parsed lines in the database in batches, diffs them against the
 * catalogue with paged queries and stores the result as the bot's one prepared import (replacing any previous
 * one, applied or not): memory holds a page of lines, never the file or its diff (CAT-D17). `file` is bytes or a
 * `source` the core reads twice in pieces (what the upload route passes). `options` default: refColumn = the
 * catalogue's reference column, or on a first import a header that looks like a reference (ref, referencia, sku,
 * code, código…), else the first header; both booleans false. ImportFileError for an unreadable file (a
 * file that fails halfway leaves nothing and keeps the previous import), NotFoundError for a bot not visible,
 * InvalidInputError({ refColumn }) for a column not in the file ("invalid") or a locked one changed ("locked").
 * The bot's lock is held only to start the import and to diff it, never while the file arrives.
 */
export async function previewImport(
  scope: Scope,
  input: { botId: string; file: { name: string; bytes: Uint8Array } | { name: string; source: CsvSource }; options?: Partial<ImportOptions> },
): Promise<ImportPreview> {
  const parsed = parseInput(fileSchema, input);
  const owner = await visibleOwner(scope, parsed.botId);
  if (owner === null) throw new NotFoundError();
  return previewImportOwned(owner.clientId, parsed);
}

/** The import of the bot when it is the one with this id and can still be worked on. */
async function preparedImport(tx: Executor, botId: string, importId: string): Promise<ImportRow> {
  const row = isUuid(importId) ? await readImportRow(tx, botId, importId) : null;
  if (!row || (row.status === "prepared" && row.expired)) throw new ConflictError("import_expired");
  return row;
}

const reviewSchema = z.strictObject({
  botId: z.string().max(128),
  importId: z.string().max(128),
  options: z.unknown(),
});

/**
 * Recomputes the prepared import with these options against the catalogue as it is now (also the "retry"
 * after `stale: "changed"`), moving its base version to the current one. It does not extend the hour.
 * ConflictError("import_expired") when the import is gone, replaced or expired, ConflictError("import_applied")
 * once applied. InvalidInputError({ refColumn }) for a column not in the file or a locked one changed.
 */
export async function reviewImport(
  scope: Scope,
  input: { botId: string; importId: string; options: ImportOptions },
): Promise<ImportPreview> {
  const { botId, importId, options } = parseInput(reviewSchema, input);
  const owner = await visibleOwner(scope, botId);
  if (owner === null) throw new NotFoundError();
  return getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const row = await preparedImport(tx, botId, importId);
    if (row.status === "applied") throw new ConflictError("import_applied");
    const catalogue = await ensureCatalogue(tx, botId, owner.clientId);
    const resolved = resolveOptions({ columns: catalogue.columns, refKey: catalogue.refKey, rowCount: await countRows(tx, botId) }, row.headers, options);
    const { setup, diff } = await planStaged(tx, row, catalogue, resolved.options);
    await tx
      .update(catImports)
      .set({ options: resolved.options, preview: previewOf(diff, resolved.locked, setup), baseVersion: catalogue.version })
      .where(eq(catImports.id, row.id));
    const stored = await readImportRow(tx, botId, row.id);
    if (!stored) throw new Error("import missing after update");
    return toPreview(stored, catalogue.version);
  });
}

/** The prepared or applied import; null when the bot is not visible or the id is unknown or replaced. */
export async function getImport(scope: Scope, input: { botId: string; importId: string }): Promise<ImportPreview | null> {
  const { botId, importId } = parseInput(z.strictObject({ botId: z.string().max(128), importId: z.string().max(128) }), input);
  if ((await visibleOwner(scope, botId)) === null || !isUuid(importId)) return null;
  const db = getDb();
  const row = await readImportRow(db, botId, importId);
  if (!row) return null;
  return toPreview(row, (await readCatalogueRecord(db, botId))?.version ?? 0);
}

const listSchema = z.strictObject({
  botId: z.string().max(128),
  importId: z.string().max(128),
  kind: z.enum(["inserted", "updated", "deleted", "errors", "ignored"]),
  cursor: z.string().max(400).optional(),
});

/**
 * One page (20) of a list of a prepared import: the lines that will be inserted, updated or ignored, the rows
 * that will be deleted (only with `deleteMissingRows`) and the lines that block, in file order (the rows to
 * delete by reference). `cursor` is the `next` of the page before; a malformed one is InvalidInputError({ cursor }).
 * Null when the bot is not visible or the import is unknown, replaced or expired; an applied import has no lines left.
 */
export async function listImportLines(
  scope: Scope,
  input: { botId: string; importId: string; kind: ImportListKind; cursor?: string },
): Promise<ImportListPage | null> {
  const { botId, importId, kind, cursor } = parseInput(listSchema, input);
  if (cursor !== undefined && !isListCursor(kind, cursor)) throw new InvalidInputError({ cursor: "invalid" });
  if ((await visibleOwner(scope, botId)) === null || !isUuid(importId)) return null;
  const db = getDb();
  const row = await readImportRow(db, botId, importId);
  if (!row || (row.status === "prepared" && row.expired)) return null;
  if (row.status === "applied") return { kind, items: [], next: null };
  const page = await listStaged(db, { importId: row.id, botId, kind, cursor: cursor ?? null, refIndex: row.refIndex, deleteMissingRows: row.options.deleteMissingRows });
  return { kind, ...page };
}

const applySchema = z.strictObject({
  botId: z.string().max(128),
  importId: z.string().max(128),
  options: z.strictObject({ refColumn: z.string(), deleteMissingRows: z.boolean(), removeMissingColumns: z.boolean() }),
  confirmLargeDelete: z.boolean(),
});

const sameOptions = (a: ImportOptions, b: ImportOptions) =>
  a.refColumn === b.refColumn && a.deleteMissingRows === b.deleteMissingRows && a.removeMissingColumns === b.removeMissingColumns;

/** Shared apply implementation for a caller that already checked the bot belongs to the client. */
type ApplyInput = { botId: string; importId: string; options: ImportOptions; confirmLargeDelete: boolean };
type ApplyResult = { counts: ImportCounts; durationMs: number; appliedAt: Date };

async function applyImportOwned(clientId: string, actor: AuditActor, parsed: ApplyInput): Promise<ApplyResult> {
  const { botId, importId, options, confirmLargeDelete } = parsed;
  return getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const row = await preparedImport(tx, botId, importId);
    if (row.result) return { counts: row.result.counts, durationMs: row.result.durationMs, appliedAt: new Date(row.result.appliedAt) };

    const startedAt = performance.now();
    const catalogue = await ensureCatalogue(tx, botId, clientId);
    if (catalogue.version !== row.baseVersion) throw new ConflictError("stale_import");
    if (!sameOptions(options, row.options)) throw new ConflictError("options_changed");
    const stored = row.preview as unknown as StoredPreview;
    if (stored.errorCount > 0) throw new ConflictError("import_blocked");
    if (stored.exceedsSizeLimit) throw new ConflictError("catalogue_too_large");
    if (stored.largeDelete && !confirmLargeDelete) throw new InvalidInputError({ confirmLargeDelete: "required" });

    // The version did not move, so this is the diff that was previewed.
    const setup = setupDiff(catalogue.columns, row.headers, row.options);
    await applyStaged(tx, { importId: row.id, botId, setup, expected: stored.counts });
    // The rows the file does not mention still hold the values of the columns being dropped, or were written before the
    // columns had roles: their searched text, price and category are built again.
    const dropsColumns = options.removeMissingColumns && setup.missingColumns.length > 0;
    if (dropsColumns || needsRoles(catalogue.columns)) await rewriteRows(tx, botId, setup.columns, new Set(dropsColumns ? setup.missingColumns : []));
    await touchCatalogue(tx, botId, { columns: setup.columns, refKey: setup.refKey, lastImportAt: new Date() });

    const result = { counts: stored.counts, durationMs: Math.round(performance.now() - startedAt), appliedAt: new Date() };
    await tx.delete(catImportRows).where(eq(catImportRows.importId, row.id));
    await tx
      .update(catImports)
      .set({ status: "applied", result: { ...result, appliedAt: result.appliedAt.toISOString() } })
      .where(eq(catImports.id, row.id));
    const columnsChanged = setup.newColumns.length > 0 || (options.removeMissingColumns && setup.missingColumns.length > 0);
    await record(actor, subject(botId, clientId), { action: "catalogue.import_apply", fields: columnsChanged ? ["rows", "columns"] : ["rows"] }, tx);
    // The counts are numbers, not values: they go to the event, never to the audit entry.
    await recordEvent(
      { level: "info", code: "catalogue.import_applied", clientId, subjectType: "bot", subjectId: botId, data: { ...stored.counts, durationMs: result.durationMs } },
      tx,
    );
    return result;
  });
}

/**
 * Applies exactly what was previewed, in one transaction under the bot's advisory lock, reading the staged
 * lines in pages and writing in batches of 1,000, and raises the version. One transaction is the safe way to
 * resume: a failure of any kind rolls everything back and the import stays prepared, so applying it again is
 * the retry, never a duplicate or a half (CAT-D17). Applying an already applied import returns its result
 * again and changes nothing. Refuses with ConflictError `import_expired` (gone, replaced or older than 1 h),
 * `stale_import` (the catalogue changed since the preview), `options_changed`, `import_blocked` (the preview has
 * line errors), `catalogue_too_large` (the data would grow past `maxDataBytes`) and
 * InvalidInputError({ confirmLargeDelete: "required" }).
 */
export async function applyImport(scope: Scope, input: ApplyInput): Promise<ApplyResult> {
  const parsed = parseInput(applySchema, input);
  const owner = await visibleOwner(scope, parsed.botId);
  if (owner === null) throw new NotFoundError();
  return applyImportOwned(owner.clientId, actorOf(scope), parsed);
}

const ingestImportSchema = z.strictObject({
  botId: z.string().max(128),
  file: importFileSchema,
  refColumn: z.string().max(CATALOGUE_LIMITS.maxLabelChars).optional(),
});

export type IngestCatalogueInput = {
  botId: string;
  file: { name: string; bytes: Uint8Array } | { name: string; source: CsvSource };
  refColumn?: string;
};

export type IngestCatalogueResult =
  | { kind: "applied"; counts: ImportCounts; durationMs: number }
  | {
      kind: "blocked";
      errorCount: number;
      errors: Array<{ line: number; code: ImportLineErrorCode | "short_line"; lines?: number[] }>;
    };

async function removeOwnImport(botId: string, importId: string): Promise<void> {
  try {
    await getDb().delete(catImports).where(and(eq(catImports.id, importId), eq(catImports.botId, botId)));
  } catch (error) {
    console.error(`Could not remove an ingest catalogue import: ${safeErrorCode(error)}`);
  }
}

/**
 * Imports a CSV for an ingest key (CAT-D20): preview and apply in one call, options fixed to keep missing rows and
 * columns, reference column optionally chosen while the catalogue is empty (empty or blank means absent). The
 * preview refuses with `stale_import` when an edit lands while the file is staged. A preview with blocking lines
 * or a line shorter than the header (`short_line`) does not apply: its own import is removed and only line, code
 * and lines (for a repeated reference) are returned, never cells or references. A failed apply also removes the
 * import it created; previewing already replaced the bot's previous prepared/applied import, so a blocked or
 * failed call leaves the bot without it, while a successful call leaves its applied result as the latest.
 */
export async function importCsvForIngest(
  credential: ClientCredential,
  input: IngestCatalogueInput,
): Promise<IngestCatalogueResult> {
  const parsed = parseInput(ingestImportSchema, input);
  const owner = await visibleOwnerOf(credential.clientId, parsed.botId);
  if (owner === null) throw new NotFoundError();
  const refColumn = parsed.refColumn?.trim();
  const options: Partial<ImportOptions> = {
    deleteMissingRows: false,
    removeMissingColumns: false,
    ...(refColumn ? { refColumn } : {}),
  };
  const preview = await previewImportOwned(owner.clientId, { botId: parsed.botId, file: parsed.file, options }, { staleIfChanged: true });
  try {
    const blockingCount = preview.errorCount + preview.shortLineCount;
    if (blockingCount > 0) {
      const errors = [
        ...preview.errors.map(({ line, code, lines }) => ({ line, code, ...(lines === undefined ? {} : { lines }) })),
        ...preview.shortLines.map((line) => ({ line, code: "short_line" as const })),
      ]
        .toSorted((a, b) => a.line - b.line)
        .slice(0, 20);
      await removeOwnImport(parsed.botId, preview.importId);
      return { kind: "blocked", errorCount: blockingCount, errors };
    }
    const applied = await applyImportOwned(
      owner.clientId,
      { type: "system", id: credential.keyId },
      { botId: parsed.botId, importId: preview.importId, options: preview.options, confirmLargeDelete: false },
    );
    return { kind: "applied", counts: applied.counts, durationMs: applied.durationMs };
  } catch (error) {
    await removeOwnImport(parsed.botId, preview.importId);
    throw error;
  }
}
