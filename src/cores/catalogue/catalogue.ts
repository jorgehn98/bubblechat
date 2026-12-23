import { isDeepStrictEqual } from "node:util";

import { and, asc, eq, gt, like, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import { getBot } from "@/cores/bots";
import { record } from "@/platform/audit";
import { CSV_BOM, toCsvRecords, type CsvDelimiter } from "@/platform/csv";
import { containsPattern, getDb } from "@/platform/db";
import { pageLimitSchema, type Page } from "@/platform/db/cursor";
import { actorOf, assertAdmin, ConflictError, InvalidInputError, isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";

import { decodeRowCursor, encodeRowCursor, scopeKeyOf } from "./internal/cursor";
import { CATALOGUE_LIMITS, SIMILAR_ROWS, SIMILARITY, WORD_SIMILARITY, MIN_FUZZY_CHARS, WRITE_BATCH } from "./internal/limits";
import { cleanText, compactRef, contentHash, foldText, normalizeRef, searchTextOf, storedBytes, valueOf } from "./internal/normalize";
import { COLUMN_ROLES, derivedKeysOf, derivedOf, needsRoles, proposeRoles } from "./internal/roles";
import { applyColumnsUpdate, checkRowValues, exceedsDataLimit, sameKeys, searchKeys } from "./internal/rules";
import {
  catalogueBytes,
  countRows,
  dataBytesColumn,
  ensureCatalogue,
  lockBot,
  readCatalogueRecord,
  rewriteRows,
  searchHead,
  toCatalogue,
  toRow,
  touchCatalogue,
  updateRows,
  visibleOwner,
} from "./internal/store";
import type { Catalogue, CatalogueColumn, CatalogueRow, ColumnRole } from "./internal/types";
import { catCatalogues, catRows } from "./schema";

/** The keys the searched text is built from, in order, as one string to compare. */
const searchedKeys = (columns: readonly CatalogueColumn[]) => searchKeys(columns).join("\0");

const subject = (botId: string, clientId: string) => ({ type: "catalogue", id: botId, clientId });

/* ---------- Reads for the panel ---------- */

/**
 * The bot's catalogue (an empty one before the first import); null when the scope cannot see the bot. A catalogue from
 * before 1.0.6 comes with the roles proposed for it (CAT-D19): the columns dialog shows them, and saving it keeps them
 * instead of storing every column as unlisted and without a role, which would leave nothing for the job to propose.
 */
export async function getCatalogue(scope: Scope, botId: string): Promise<Catalogue | null> {
  const owner = await visibleOwner(scope, botId);
  if (owner === null) return null;
  const db = getDb();
  const [stored, rowCount] = await Promise.all([readCatalogueRecord(db, botId), countRows(db, botId)]);
  const catalogue = toCatalogue(botId, owner.clientId, stored, rowCount);
  return catalogue.refKey !== null && needsRoles(catalogue.columns) ? { ...catalogue, columns: proposeRoles(catalogue.columns, catalogue.refKey) } : catalogue;
}

const listSchema = z.strictObject({
  // Not shape-checked here: a malformed id gets the empty page of an unknown bot.
  botId: z.string().max(128),
  search: z.string().max(200, "too_long").optional(),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
});

export type ListRowsInput = z.input<typeof listSchema>;

/**
 * Rows ordered by normalised reference (then id), cursor bound to the scope. `search` matches, normalised,
 * a part of the reference or of the searchable columns. A bot the scope cannot see gives an empty
 * page with total 0. An undecodable or foreign cursor is InvalidCursorError, whether or not the bot is visible.
 */
export async function listRows(scope: Scope, input: ListRowsInput): Promise<Page<CatalogueRow>> {
  const { botId, search, cursor, limit } = parseInput(listSchema, input);
  const scopeKey = scopeKeyOf(scope.kind === "client" ? scope.clientId : null, botId);
  const after = cursor === undefined ? undefined : decodeRowCursor(cursor, scopeKey);
  if ((await visibleOwner(scope, botId)) === null) return { items: [], nextCursor: null, total: 0 };

  const byRef = normalizeRef(search ?? "");
  const byText = foldText(search ?? "");
  const matching = or(
    byRef === "" ? undefined : like(catRows.refNorm, containsPattern(byRef)),
    byText === "" ? undefined : like(catRows.searchText, containsPattern(byText)),
  );
  const filter = and(eq(catRows.botId, botId), matching);
  const db = getDb();
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({ id: catRows.id, botId: catRows.botId, ref: catRows.ref, refNorm: catRows.refNorm, data: catRows.data, updatedAt: catRows.updatedAt })
      .from(catRows)
      .where(and(filter, after ? sql`(${catRows.refNorm}, ${catRows.id}) > (${after.refNorm}, ${after.id}::uuid)` : undefined))
      .orderBy(asc(catRows.refNorm), asc(catRows.id))
      .limit(limit + 1),
    db.select({ total: sql<number>`count(*)::int` }).from(catRows).where(filter),
  ]);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(toRow),
    nextCursor: rows.length > limit && last ? encodeRowCursor({ refNorm: last.refNorm, id: last.id }, scopeKey) : null,
    total: totalRow?.total ?? 0,
  };
}

/**
 * Rows close to a search that matched none: up to 20 by trigram similarity of the reference (`ref_compact`) and
 * of the start of the searched text, with the thresholds and the columns the agent's search uses (CAT-D9). For the "did you
 * mean" of the panel's table, so it takes no cursor and has no total. Empty for a bot the scope cannot see, a
 * search under 3 characters or no similar row.
 */
export async function similarRows(scope: Scope, input: { botId: string; search: string; limit?: number }): Promise<CatalogueRow[]> {
  const { botId, search, limit } = parseInput(
    z.strictObject({ botId: z.string().max(128), search: z.string().max(200, "too_long"), limit: z.number().int().min(1).max(SIMILAR_ROWS).optional() }),
    input,
  );
  const text = cleanText(search);
  const folded = foldText(text);
  const compact = compactRef(text);
  if (folded.length < MIN_FUZZY_CHARS || (await visibleOwner(scope, botId)) === null) return [];
  const byRef = compact.length >= MIN_FUZZY_CHARS ? sql`${catRows.refCompact} % ${compact}` : undefined;
  // Over the start of the text, as the agent's fuzzy tiers: over the whole of it, a word no row has is close to almost every long row, and each was compared whole (seconds).
  const byText = sql`${folded} <% ${searchHead}`;
  const closeness = sql`greatest(${compact === "" ? sql`0` : sql`similarity(${catRows.refCompact}, ${compact})`}, word_similarity(${folded}, ${searchHead}))`;
  const rows = await getDb().transaction(async (tx) => {
    // Local to this transaction (set_config's last argument), so the pooled connection keeps nothing.
    await tx.execute(sql`select set_config('pg_trgm.similarity_threshold', ${SIMILARITY}, true), set_config('pg_trgm.word_similarity_threshold', ${WORD_SIMILARITY}, true)`);
    return tx
      .select({ id: catRows.id, botId: catRows.botId, ref: catRows.ref, data: catRows.data, updatedAt: catRows.updatedAt })
      .from(catRows)
      .where(and(eq(catRows.botId, botId), or(byRef, byText)))
      .orderBy(sql`${closeness} desc`, asc(catRows.refNorm))
      .limit(limit ?? SIMILAR_ROWS);
  });
  return rows.map(toRow);
}

/** One row, with the hash of its values (`upsertRow`'s `expectedHash`); null when missing, malformed or not visible. */
export async function getRow(scope: Scope, rowId: string): Promise<(CatalogueRow & { contentHash: string }) | null> {
  if (!isUuid(rowId)) return null;
  // The row's client comes from its catalogue, so the scope is checked in the same query.
  const [row] = await getDb()
    .select({ id: catRows.id, botId: catRows.botId, ref: catRows.ref, data: catRows.data, updatedAt: catRows.updatedAt, contentHash: catRows.contentHash })
    .from(catRows)
    .innerJoin(catCatalogues, eq(catCatalogues.botId, catRows.botId))
    .where(and(eq(catRows.id, rowId), scope.kind === "client" ? eq(catCatalogues.clientId, scope.clientId) : undefined));
  return row ? { ...toRow(row), contentHash: row.contentHash } : null;
}

/** ASCII-safe part of a file name from a bot's name. */
function slug(name: string, fallback: string): string {
  const text = foldText(name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return text === "" ? fallback : text;
}

/**
 * The whole catalogue as CSV (headers are the column keys, reference first, then display order), in
 * pieces: the BOM and header, then batches of rows read by reference as they are asked for, so no more
 * than one batch is in memory. Re-importing it gives everything "unchanged". Who may export is decided
 * here, before the first piece: null when the scope cannot see the bot, ConflictError("no_columns")
 * before the first import.
 *
 * An export is the catalogue at one version: if a write lands while it runs, reading `chunks` throws and
 * the download fails, instead of handing out a file that mixes two states. No transaction or connection is
 * held between batches, so a slow download costs the pool nothing (CAT-D15).
 */
export async function exportCsv(
  scope: Scope,
  botId: string,
  options: { delimiter: CsvDelimiter },
): Promise<{ filename: string; chunks: AsyncGenerator<string, void, void> } | null> {
  const bot = await getBot(scope, botId);
  if (bot === null) return null;
  const db = getDb();
  const stored = await readCatalogueRecord(db, botId);
  if (!stored || stored.refKey === null) throw new ConflictError("no_columns");
  const { refKey, columns, version } = stored;
  const keys = [refKey, ...columns.map((column) => column.key).filter((key) => key !== refKey)];

  async function* chunks(): AsyncGenerator<string, void, void> {
    yield CSV_BOM + toCsvRecords([keys], options);
    let after: string | undefined;
    for (;;) {
      // The normalised reference is unique per bot: it is the whole keyset.
      const batch = await db
        .select({ refNorm: catRows.refNorm, data: catRows.data })
        .from(catRows)
        .where(and(eq(catRows.botId, botId), after === undefined ? undefined : gt(catRows.refNorm, after)))
        .orderBy(asc(catRows.refNorm))
        .limit(WRITE_BATCH);
      // After the read: a write that the batch could see has already raised the version.
      if ((await readCatalogueRecord(db, botId))?.version !== version) throw new Error(`catalogue of bot ${botId} changed during the export`);
      yield toCsvRecords(
        batch.map(({ data }) => keys.map((key) => valueOf(data, key))),
        options,
      );
      if (batch.length < WRITE_BATCH) return;
      after = batch.at(-1)?.refNorm;
    }
  }

  return { filename: `catalogue-${slug(bot.name, botId.slice(0, 8))}.csv`, chunks: chunks() };
}

/* ---------- Commands for the panel ---------- */

const upsertSchema = z.strictObject({
  botId: z.string().max(128),
  rowId: z.string().max(128).optional(),
  expectedHash: z.string().max(128).optional(),
  values: z.record(z.string(), z.string()),
});

/**
 * Creates (`rowId` absent) or replaces a row. `values` by column key; unknown keys are InvalidInputError
 * (`unknown_column`). Field errors are keyed by column key: `required` (empty reference), `too_long`
 * (ref > 200 or cell > 5,000), `duplicate_ref` (another row has the same normalised reference).
 * ConflictError("no_columns") before the first import and
 * ConflictError("catalogue_too_large") for a save that grows the data past `maxDataBytes`.
 * With `expectedHash` (the row's `contentHash` when it was read), ConflictError("row_changed") if its values are
 * others by now, whoever changed them: `values` replaces the whole row, so it would undo that change (CAT-D5).
 * NotFoundError for an unknown bot or a row of another bot. Saving what is already stored changes and records nothing.
 */
export async function upsertRow(scope: Scope, input: { botId: string; rowId?: string; expectedHash?: string; values: Record<string, string> }): Promise<{ id: string }> {
  const { botId, rowId, expectedHash, values } = parseInput(upsertSchema, input);
  const owner = await visibleOwner(scope, botId);
  if (owner === null || (rowId !== undefined && !isUuid(rowId))) throw new NotFoundError();
  return getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const catalogue = await ensureCatalogue(tx, botId, owner.clientId);
    if (catalogue.refKey === null) throw new ConflictError("no_columns");
    const existing =
      rowId === undefined
        ? undefined
        : (await tx.select({ id: catRows.id, ref: catRows.ref, contentHash: catRows.contentHash, searchText: catRows.searchText, bytes: dataBytesColumn }).from(catRows).where(and(eq(catRows.id, rowId), eq(catRows.botId, botId))))[0];
    if (rowId !== undefined && !existing) throw new NotFoundError();

    const { data, errors } = checkRowValues(catalogue.columns, catalogue.refKey, values);
    const ref = valueOf(data, catalogue.refKey);
    const refNorm = normalizeRef(ref);
    const hash = contentHash(data);
    if (existing && errors.size === 0 && existing.ref === ref && existing.contentHash === hash) return { id: existing.id };
    // Before any field error: a column that is gone, or a reference taken meanwhile, is part of what changed.
    if (existing && expectedHash !== undefined && expectedHash !== existing.contentHash) throw new ConflictError("row_changed");
    if (!errors.has(catalogue.refKey)) {
      const [clash] = await tx
        .select({ id: catRows.id })
        .from(catRows)
        .where(and(eq(catRows.botId, botId), eq(catRows.refNorm, refNorm), existing ? ne(catRows.id, existing.id) : undefined));
      if (clash) errors.set(catalogue.refKey, "duplicate_ref");
    }
    if (errors.size > 0) throw new InvalidInputError(Object.fromEntries(errors));

    const write = {
      ref,
      refNorm,
      refCompact: compactRef(ref),
      data,
      contentHash: hash,
      searchText: searchTextOf(data, searchKeys(catalogue.columns)),
      ...derivedOf(data, derivedKeysOf(catalogue.columns)),
    };
    // Only a save that grows the row can be refused, so the others do not add up the catalogue.
    const growth = storedBytes(data) - (existing?.bytes ?? 0);
    if (growth > 0) {
      const total = await catalogueBytes(tx, botId);
      if (exceedsDataLimit(total, total + growth)) throw new ConflictError("catalogue_too_large");
    }
    let id: string;
    if (existing) {
      await updateRows(tx, botId, [{ id: existing.id, ...write }]);
      id = existing.id;
    } else {
      const [created] = await tx.insert(catRows).values({ botId, ...write }).returning({ id: catRows.id });
      if (!created) throw new Error("insert returned no row");
      id = created.id;
    }
    // One row: its words, not every row's (a full read took 5 s with 100,000 rows).
    await touchCatalogue(tx, botId, {}, { words: { before: existing ? [existing.searchText] : [], after: [write.searchText] } });
    await record(actorOf(scope), subject(botId, owner.clientId), { action: existing ? "catalogue.row_update" : "catalogue.row_create", fields: ["row"] }, tx);
    return { id };
  });
}

/** NotFoundError when the row is not of that bot or not visible. */
export async function deleteRow(scope: Scope, input: { botId: string; rowId: string }): Promise<void> {
  const { botId, rowId } = parseInput(z.strictObject({ botId: z.string().max(128), rowId: z.string().max(128) }), input);
  const owner = await visibleOwner(scope, botId);
  if (owner === null || !isUuid(rowId)) throw new NotFoundError();
  await getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const deleted = await tx.delete(catRows).where(and(eq(catRows.id, rowId), eq(catRows.botId, botId))).returning({ searchText: catRows.searchText });
    if (deleted.length === 0) throw new NotFoundError();
    await touchCatalogue(tx, botId, {}, { words: { before: deleted.map((row) => row.searchText), after: [] } });
    await record(actorOf(scope), subject(botId, owner.clientId), { action: "catalogue.row_delete", fields: ["row"] }, tx);
  });
}

const columnsSchema = z.strictObject({
  botId: z.string().max(128),
  columns: z
    .array(
      z.strictObject({
        key: z.string().max(CATALOGUE_LIMITS.maxLabelChars),
        label: z.string().max(CATALOGUE_LIMITS.maxCellChars),
        agentVisible: z.boolean(),
        searchable: z.boolean(),
        inList: z.boolean().optional(),
        role: z.enum(COLUMN_ROLES).nullable().optional(),
      }),
    )
    .max(CATALOGUE_LIMITS.maxColumns),
  remove: z.array(z.string().max(CATALOGUE_LIMITS.maxLabelChars)).max(CATALOGUE_LIMITS.maxColumns),
  confirmRemove: z.boolean(),
});

/**
 * Labels, flags and roles of every current column, in the order to keep, plus the keys to remove. Field errors:
 * `label.<key>` → `required` | `too_long`; `role.<key>` → `duplicate`; `remove` → `confirm_required` | `ref_column` | `invalid`.
 * ConflictError("columns_changed") when `columns` does not list exactly the current keys. `inList` and `role` left
 * out keep what the column had; a role (CAT-D19) only takes effect on a column visible to the agent.
 * The reference column stays agent-visible, searchable and listed. Changing nothing records nothing.
 */
export async function updateColumns(
  scope: Scope,
  input: {
    botId: string;
    columns: Array<{ key: string; label: string; agentVisible: boolean; searchable: boolean; inList?: boolean; role?: ColumnRole | null }>;
    remove: string[];
    confirmRemove: boolean;
  },
): Promise<void> {
  const parsed = parseInput(columnsSchema, input);
  const owner = await visibleOwner(scope, parsed.botId);
  if (owner === null) throw new NotFoundError();
  const { botId } = parsed;
  await getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const catalogue = await ensureCatalogue(tx, botId, owner.clientId);
    if (!sameKeys(parsed.columns.map((column) => column.key), catalogue.columns.map((column) => column.key))) {
      throw new ConflictError("columns_changed");
    }
    // Without columns there is nothing to update (and no reference column to protect).
    if (catalogue.refKey === null) return;
    const { columns, removed, errors } = applyColumnsUpdate(catalogue.columns, catalogue.refKey, parsed);
    if (errors.size > 0) throw new InvalidInputError(Object.fromEntries(errors));
    if (removed.length === 0 && isDeepStrictEqual(columns, catalogue.columns)) return;

    // The searched text, the price and the category of every row follow the columns they are read from.
    const rowsChange =
      removed.length > 0 ||
      searchedKeys(columns) !== searchedKeys(catalogue.columns) ||
      !isDeepStrictEqual(derivedKeysOf(columns), derivedKeysOf(catalogue.columns));
    if (rowsChange) await rewriteRows(tx, botId, columns, new Set(removed));
    // After the rows: it brings the words of their searched text up to them, when it changed.
    await touchCatalogue(tx, botId, { columns }, { words: rowsChange ? "all" : "unchanged" });
    await record(
      actorOf(scope),
      subject(botId, owner.clientId),
      { action: "catalogue.columns_update", fields: removed.length > 0 ? ["columns", "removedColumns"] : ["columns"] },
      tx,
    );
  });
}

/** Admin only (ForbiddenError otherwise). Setting what it already is changes nothing and records nothing. */
export async function setAgentEnabled(scope: Scope, botId: string, enabled: boolean): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(z.boolean(), enabled);
  const owner = await visibleOwner(scope, botId);
  if (owner === null) throw new NotFoundError();
  await getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const catalogue = await ensureCatalogue(tx, botId, owner.clientId);
    if (catalogue.agentEnabled === wanted) return;
    // Not a write of rows or columns: it must not leave a prepared import stale (CAT-D5).
    await tx.update(catCatalogues).set({ agentEnabled: wanted, updatedAt: sql`now()` }).where(eq(catCatalogues.botId, botId));
    await record(
      actorOf(scope),
      subject(botId, owner.clientId),
      { action: wanted ? "catalogue.agent_enable" : "catalogue.agent_disable", fields: ["agentEnabled"] },
      tx,
    );
  });
}
