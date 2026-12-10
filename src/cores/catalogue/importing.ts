import { eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";

import { record } from "@/platform/audit";
import { getDb, type Executor } from "@/platform/db";
import { record as recordEvent } from "@/platform/events";
import { actorOf, ConflictError, InvalidInputError, isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";

import { coversColumns, diffImport, targetKeys, type Diff } from "./internal/diff";
import { parseFile, resolveOptions, type ParsedFile } from "./internal/file";
import { CATALOGUE_LIMITS, PREVIEW_LIST, SAMPLE_CELL_CHARS, SAMPLE_ROWS } from "./internal/limits";
import {
  countRows,
  deleteRows,
  ensureCatalogue,
  insertRows,
  loadCurrent,
  lockBot,
  readCatalogueRecord,
  rewriteRows,
  touchCatalogue,
  updateRows,
  visibleOwner,
  type CatalogueRecord,
} from "./internal/store";
import { exceedsDataLimit } from "./internal/rules";
import { ImportFileError, type ImportCounts, type ImportOptions, type ImportPreview } from "./internal/types";
import { catImports, type StoredFile } from "./schema";

const subject = (botId: string, clientId: string) => ({ type: "catalogue", id: botId, clientId });

/** What the preview holds besides what the import row keeps in columns. */
type StoredPreview = Pick<
  ImportPreview,
  "refColumnLocked" | "counts" | "ignoredLines" | "newColumns" | "missingColumns" | "currentRows" | "largeDelete" | "errors" | "errorCount" | "shortLines" | "shortLineCount" | "sample" | "exceedsRowLimit" | "exceedsSizeLimit"
>;

type ImportRow = typeof catImports.$inferSelect & { expired: boolean };

// "Expired" is decided by the database's clock, the one that set expires_at.
const importColumns = { ...getTableColumns(catImports), expired: sql<boolean>`${catImports.expiresAt} <= now()` };

/**
 * The import of the bot. `rows` (up to 20 MB of parsed cells) are only loaded for what diffs or applies
 * them; what only shows the preview gets an empty list.
 */
async function readImportRow(db: Executor, botId: string, withRows = false): Promise<ImportRow | null> {
  const columns = withRows ? importColumns : { ...importColumns, rows: sql<ImportRow["rows"]>`'[]'::jsonb` };
  const [row] = await db.select(columns).from(catImports).where(eq(catImports.botId, botId));
  return row ?? null;
}

/** The preview as readers see it: staleness is decided now, from the clock of the database and the catalogue's version. */
function toPreview(row: ImportRow, version: number): ImportPreview {
  const stored = row.preview as unknown as StoredPreview;
  const stale = row.status === "applied" ? null : row.expired ? "expired" : version !== row.baseVersion ? "changed" : null;
  return {
    importId: row.id,
    botId: row.botId,
    status: row.status,
    stale,
    file: row.file,
    fileColumns: row.headers,
    options: row.options,
    ...stored,
    result: row.result
      ? { counts: row.result.counts, durationMs: row.result.durationMs, appliedAt: new Date(row.result.appliedAt) }
      : null,
  };
}

/** The diff of a file against the catalogue as it is now, under the bot's lock. */
async function diffAgainstCatalogue(
  tx: Executor,
  catalogue: CatalogueRecord,
  file: { headers: string[]; rows: ParsedFile["rows"] },
  options: ImportOptions,
): Promise<{ diff: Diff; currentRows: number }> {
  const covers = coversColumns(catalogue.columns, targetKeys(file.headers, catalogue.columns));
  const current = await loadCurrent(tx, catalogue.botId, !covers);
  const diff = diffImport({ columns: catalogue.columns, current, headers: file.headers, rows: file.rows, options });
  // A catalogue keeps adding columns across imports; the file's own limit is checked when reading it.
  if (diff.columns.length > CATALOGUE_LIMITS.maxColumns) throw new ImportFileError("too_many_columns", 0);
  return { diff, currentRows: current.length };
}

function previewOf(diff: Diff, file: { headers: string[]; rows: ParsedFile["rows"] }, locked: boolean, currentRows: number): StoredPreview {
  const width = file.headers.length;
  return {
    refColumnLocked: locked,
    counts: diff.counts,
    ignoredLines: diff.ignoredLines.slice(0, PREVIEW_LIST),
    newColumns: diff.newColumns,
    missingColumns: diff.missingColumns,
    currentRows,
    largeDelete: diff.largeDelete,
    // A reference repeated many times would otherwise list every one of its lines.
    errors: diff.errors.slice(0, PREVIEW_LIST).map((error) => (error.lines ? { ...error, lines: error.lines.slice(0, PREVIEW_LIST) } : error)),
    errorCount: diff.errors.length,
    shortLines: diff.shortLines.slice(0, PREVIEW_LIST),
    shortLineCount: diff.shortLines.length,
    sample: {
      columns: file.headers,
      rows: file.rows
        .slice(0, SAMPLE_ROWS)
        .map((row) => Array.from({ length: width }, (_, index) => (row.cells[index] ?? "").slice(0, SAMPLE_CELL_CHARS).toWellFormed())),
    },
    exceedsRowLimit: diff.rowsAfter > CATALOGUE_LIMITS.maxRows,
    exceedsSizeLimit: exceedsDataLimit(diff.bytesBefore, diff.bytesAfter),
  };
}

const fileSchema = z.strictObject({
  botId: z.string().max(128),
  file: z.strictObject({ name: z.string().max(1000), bytes: z.instanceof(Uint8Array) }),
  options: z.unknown().optional(),
});

/**
 * Parses the file (platform/csv, formula escapes undone), diffs it against the catalogue and stores it as
 * the bot's one prepared import (replacing any previous one, applied or not). `options` default: refColumn
 * = the catalogue's reference column, or on a first import a header that looks like a reference
 * (ref, referencia, sku, code, código…), else the first header; both booleans false.
 * ImportFileError for an unreadable file, NotFoundError for a bot not visible,
 * InvalidInputError({ refColumn }) for a column not in the file ("invalid") or a locked one changed ("locked").
 */
export async function previewImport(
  scope: Scope,
  input: { botId: string; file: { name: string; bytes: Uint8Array }; options?: Partial<ImportOptions> },
): Promise<ImportPreview> {
  const { botId, file, options } = parseInput(fileSchema, input);
  const owner = await visibleOwner(scope, botId);
  if (owner === null) throw new NotFoundError();
  const parsed = parseFile(file);
  return getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const catalogue = await ensureCatalogue(tx, botId, owner.clientId);
    const resolved = resolveOptions({ columns: catalogue.columns, refKey: catalogue.refKey, rowCount: await countRows(tx, botId) }, parsed.headers, options);
    const { diff, currentRows } = await diffAgainstCatalogue(tx, catalogue, parsed, resolved.options);
    const values = {
      botId,
      id: crypto.randomUUID(),
      file: { name: parsed.name, encoding: parsed.encoding, delimiter: parsed.delimiter, lines: parsed.rows.length, columns: parsed.headers.length } satisfies StoredFile,
      headers: parsed.headers,
      rows: parsed.rows,
      options: resolved.options,
      preview: previewOf(diff, parsed, resolved.locked, currentRows),
      baseVersion: catalogue.version,
      status: "prepared" as const,
      result: null,
      createdAt: sql`now()`,
      expiresAt: sql`now() + interval '1 hour'`,
    };
    const { botId: _same, ...replacement } = values;
    await tx.insert(catImports).values(values).onConflictDoUpdate({ target: catImports.botId, set: replacement });
    const stored = await readImportRow(tx, botId);
    if (!stored) throw new Error("import missing after insert");
    return toPreview(stored, catalogue.version);
  });
}

/** The import of the bot when it is the one with this id and can still be worked on. */
async function preparedImport(tx: Executor, botId: string, importId: string): Promise<ImportRow> {
  const row = await readImportRow(tx, botId, true);
  if (!row || !isUuid(importId) || row.id !== importId || (row.status === "prepared" && row.expired)) {
    throw new ConflictError("import_expired");
  }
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
    const file = { headers: row.headers, rows: row.rows };
    const { diff, currentRows } = await diffAgainstCatalogue(tx, catalogue, file, resolved.options);
    const preview = previewOf(diff, file, resolved.locked, currentRows);
    await tx.update(catImports).set({ options: resolved.options, preview, baseVersion: catalogue.version }).where(eq(catImports.botId, botId));
    const stored = await readImportRow(tx, botId);
    if (!stored) throw new Error("import missing after update");
    return toPreview(stored, catalogue.version);
  });
}

/** The prepared or applied import; null when the bot is not visible or the id is unknown or replaced. */
export async function getImport(scope: Scope, input: { botId: string; importId: string }): Promise<ImportPreview | null> {
  const { botId, importId } = parseInput(z.strictObject({ botId: z.string().max(128), importId: z.string().max(128) }), input);
  if ((await visibleOwner(scope, botId)) === null || !isUuid(importId)) return null;
  const db = getDb();
  const row = await readImportRow(db, botId);
  if (!row || row.id !== importId) return null;
  return toPreview(row, (await readCatalogueRecord(db, botId))?.version ?? 0);
}

const applySchema = z.strictObject({
  botId: z.string().max(128),
  importId: z.string().max(128),
  options: z.strictObject({ refColumn: z.string(), deleteMissingRows: z.boolean(), removeMissingColumns: z.boolean() }),
  confirmLargeDelete: z.boolean(),
});

const sameOptions = (a: ImportOptions, b: ImportOptions) =>
  a.refColumn === b.refColumn && a.deleteMissingRows === b.deleteMissingRows && a.removeMissingColumns === b.removeMissingColumns;

/**
 * Applies exactly what was previewed, in one transaction under the bot's advisory lock, in batches of
 * 1,000, and raises the version. Applying an already applied import returns its result again and changes
 * nothing. Refuses with ConflictError `import_expired` (gone, replaced or older than 1 h), `stale_import` (the
 * catalogue changed since the preview), `options_changed`, `import_blocked` (the preview has line errors),
 * `too_many_rows` (the catalogue would pass 50,000 rows), `catalogue_too_large` (the data would grow past
 * `maxDataBytes`) and InvalidInputError({ confirmLargeDelete: "required" }).
 */
export async function applyImport(
  scope: Scope,
  input: { botId: string; importId: string; options: ImportOptions; confirmLargeDelete: boolean },
): Promise<{ counts: ImportCounts; durationMs: number; appliedAt: Date }> {
  const { botId, importId, options, confirmLargeDelete } = parseInput(applySchema, input);
  const owner = await visibleOwner(scope, botId);
  if (owner === null) throw new NotFoundError();
  return getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const row = await preparedImport(tx, botId, importId);
    if (row.result) return { counts: row.result.counts, durationMs: row.result.durationMs, appliedAt: new Date(row.result.appliedAt) };

    const startedAt = performance.now();
    const catalogue = await ensureCatalogue(tx, botId, owner.clientId);
    if (catalogue.version !== row.baseVersion) throw new ConflictError("stale_import");
    if (!sameOptions(options, row.options)) throw new ConflictError("options_changed");
    const stored = row.preview as unknown as StoredPreview;
    if (stored.errorCount > 0) throw new ConflictError("import_blocked");
    if (stored.exceedsRowLimit) throw new ConflictError("too_many_rows");
    if (stored.exceedsSizeLimit) throw new ConflictError("catalogue_too_large");
    if (stored.largeDelete && !confirmLargeDelete) throw new InvalidInputError({ confirmLargeDelete: "required" });

    // The version did not move, so this is the diff that was previewed.
    const { diff } = await diffAgainstCatalogue(tx, catalogue, { headers: row.headers, rows: row.rows }, row.options);
    // jsonb does not keep key order, so the counts are compared by name.
    if ((Object.keys(diff.counts) as Array<keyof ImportCounts>).some((key) => diff.counts[key] !== stored.counts[key])) throw new ConflictError("stale_import");

    // Again on this diff: a preview stored before the limit existed does not say.
    if (exceedsDataLimit(diff.bytesBefore, diff.bytesAfter)) throw new ConflictError("catalogue_too_large");

    await deleteRows(tx, botId, diff.deleteIds);
    await updateRows(tx, botId, diff.updates);
    await insertRows(tx, botId, diff.inserts);
    // The rows the file does not mention still hold the values of the columns being dropped.
    if (options.removeMissingColumns && diff.missingColumns.length > 0) await rewriteRows(tx, botId, diff.columns, new Set(diff.missingColumns));
    await touchCatalogue(tx, botId, { columns: diff.columns, refKey: diff.refKey, lastImportAt: new Date() });

    const result = { counts: diff.counts, durationMs: Math.round(performance.now() - startedAt), appliedAt: new Date() };
    await tx
      .update(catImports)
      .set({ status: "applied", result: { ...result, appliedAt: result.appliedAt.toISOString() }, rows: [] })
      .where(eq(catImports.botId, botId));
    const columnsChanged = diff.newColumns.length > 0 || (options.removeMissingColumns && diff.missingColumns.length > 0);
    await record(actorOf(scope), subject(botId, owner.clientId), { action: "catalogue.import_apply", fields: columnsChanged ? ["rows", "columns"] : ["rows"] }, tx);
    // The counts are numbers, not values: they go to the event, never to the audit entry.
    await recordEvent(
      { level: "info", code: "catalogue.import_applied", clientId: owner.clientId, subjectType: "bot", subjectId: botId, data: { ...diff.counts, durationMs: result.durationMs } },
      tx,
    );
    return result;
  });
}
