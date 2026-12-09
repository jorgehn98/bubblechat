import { isDeepStrictEqual } from "node:util";

import { and, asc, eq, like, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import { getBot } from "@/cores/bots";
import { record } from "@/platform/audit";
import { toCsv, type CsvDelimiter } from "@/platform/csv";
import { containsPattern, getDb, type Executor } from "@/platform/db";
import { pageLimitSchema, type Page } from "@/platform/db/cursor";
import { actorOf, assertAdmin, ConflictError, InvalidInputError, isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";

import { decodeRowCursor, encodeRowCursor, scopeKeyOf } from "./internal/cursor";
import { CATALOGUE_LIMITS, WRITE_BATCH } from "./internal/limits";
import { compactRef, contentHash, foldText, normalizeRef, searchTextOf, valueOf } from "./internal/normalize";
import { applyColumnsUpdate, checkRowValues, sameKeys } from "./internal/rules";
import {
  countRows,
  ensureCatalogue,
  lockBot,
  readCatalogueRecord,
  toCatalogue,
  toRow,
  touchCatalogue,
  updateRows,
  visibleOwner,
} from "./internal/store";
import type { Catalogue, CatalogueColumn, CatalogueRow } from "./internal/types";
import { catCatalogues, catRows } from "./schema";

/** The searchable keys in order, as one string to compare. */
const searchableKeys = (columns: readonly CatalogueColumn[]) => columns.filter((column) => column.searchable).map((column) => column.key).join("\0");

const subject = (botId: string, clientId: string) => ({ type: "catalogue", id: botId, clientId });

/* ---------- Reads for the panel ---------- */

/** The bot's catalogue (an empty one before the first import); null when the scope cannot see the bot. */
export async function getCatalogue(scope: Scope, botId: string): Promise<Catalogue | null> {
  const owner = await visibleOwner(scope, botId);
  if (owner === null) return null;
  const db = getDb();
  const [stored, rowCount] = await Promise.all([readCatalogueRecord(db, botId), countRows(db, botId)]);
  return toCatalogue(botId, owner.clientId, stored, rowCount);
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

/** One row; null when missing, malformed or not visible. */
export async function getRow(scope: Scope, rowId: string): Promise<CatalogueRow | null> {
  if (!isUuid(rowId)) return null;
  // The row's client comes from its catalogue, so the scope is checked in the same query.
  const [row] = await getDb()
    .select({ id: catRows.id, botId: catRows.botId, ref: catRows.ref, data: catRows.data, updatedAt: catRows.updatedAt })
    .from(catRows)
    .innerJoin(catCatalogues, eq(catCatalogues.botId, catRows.botId))
    .where(and(eq(catRows.id, rowId), scope.kind === "client" ? eq(catCatalogues.clientId, scope.clientId) : undefined));
  return row ? toRow(row) : null;
}

/** ASCII-safe part of a file name from a bot's name. */
function slug(name: string, fallback: string): string {
  const text = foldText(name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return text === "" ? fallback : text;
}

/**
 * The whole catalogue as CSV (headers are the column keys, reference first, then display order) with
 * `toCsv`; re-importing it gives everything "unchanged". Null when the scope cannot see the bot;
 * ConflictError("no_columns") before the first import.
 */
export async function exportCsv(
  scope: Scope,
  botId: string,
  options: { delimiter: CsvDelimiter },
): Promise<{ filename: string; csv: string } | null> {
  const bot = await getBot(scope, botId);
  if (bot === null) return null;
  const db = getDb();
  const stored = await readCatalogueRecord(db, botId);
  if (!stored || stored.refKey === null) throw new ConflictError("no_columns");
  const keys = [stored.refKey, ...stored.columns.map((column) => column.key).filter((key) => key !== stored.refKey)];
  const rows = await db
    .select({ data: catRows.data })
    .from(catRows)
    .where(eq(catRows.botId, botId))
    .orderBy(asc(catRows.refNorm), asc(catRows.id));
  const csv = toCsv(
    keys,
    rows.map(({ data }) => keys.map((key) => valueOf(data, key))),
    options,
  );
  return { filename: `catalogue-${slug(bot.name, botId.slice(0, 8))}.csv`, csv };
}

/* ---------- Commands for the panel ---------- */

const upsertSchema = z.strictObject({
  botId: z.string().max(128),
  rowId: z.string().max(128).optional(),
  values: z.record(z.string(), z.string()),
});

/**
 * Creates (`rowId` absent) or replaces a row. `values` by column key; unknown keys are InvalidInputError
 * (`unknown_column`). Field errors are keyed by column key: `required` (empty reference), `too_long`
 * (ref > 200 or cell > 5,000), `duplicate_ref` (another row has the same normalised reference).
 * ConflictError("no_columns") before the first import, ConflictError("too_many_rows") past 50,000.
 * NotFoundError for an unknown bot or a row of another bot. Saving what is already stored changes and records nothing.
 */
export async function upsertRow(scope: Scope, input: { botId: string; rowId?: string; values: Record<string, string> }): Promise<{ id: string }> {
  const { botId, rowId, values } = parseInput(upsertSchema, input);
  const owner = await visibleOwner(scope, botId);
  if (owner === null || (rowId !== undefined && !isUuid(rowId))) throw new NotFoundError();
  return getDb().transaction(async (tx) => {
    await lockBot(tx, botId);
    const catalogue = await ensureCatalogue(tx, botId, owner.clientId);
    if (catalogue.refKey === null) throw new ConflictError("no_columns");
    const existing =
      rowId === undefined
        ? undefined
        : (await tx.select({ id: catRows.id, ref: catRows.ref, contentHash: catRows.contentHash }).from(catRows).where(and(eq(catRows.id, rowId), eq(catRows.botId, botId))))[0];
    if (rowId !== undefined && !existing) throw new NotFoundError();

    const { data, errors } = checkRowValues(catalogue.columns, catalogue.refKey, values);
    const ref = valueOf(data, catalogue.refKey);
    const refNorm = normalizeRef(ref);
    if (!errors.has(catalogue.refKey)) {
      const [clash] = await tx
        .select({ id: catRows.id })
        .from(catRows)
        .where(and(eq(catRows.botId, botId), eq(catRows.refNorm, refNorm), existing ? ne(catRows.id, existing.id) : undefined));
      if (clash) errors.set(catalogue.refKey, "duplicate_ref");
    }
    if (errors.size > 0) throw new InvalidInputError(Object.fromEntries(errors));

    const hash = contentHash(data);
    if (existing && existing.ref === ref && existing.contentHash === hash) return { id: existing.id };
    const write = {
      ref,
      refNorm,
      refCompact: compactRef(ref),
      data,
      contentHash: hash,
      searchText: searchTextOf(data, catalogue.columns.filter((column) => column.searchable).map((column) => column.key)),
    };
    let id: string;
    if (existing) {
      await updateRows(tx, botId, [{ id: existing.id, ...write }]);
      id = existing.id;
    } else {
      if ((await countRows(tx, botId)) >= CATALOGUE_LIMITS.maxRows) throw new ConflictError("too_many_rows");
      const [created] = await tx.insert(catRows).values({ botId, ...write }).returning({ id: catRows.id });
      if (!created) throw new Error("insert returned no row");
      id = created.id;
    }
    await touchCatalogue(tx, botId);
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
    const deleted = await tx.delete(catRows).where(and(eq(catRows.id, rowId), eq(catRows.botId, botId))).returning({ id: catRows.id });
    if (deleted.length === 0) throw new NotFoundError();
    await touchCatalogue(tx, botId);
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
      }),
    )
    .max(CATALOGUE_LIMITS.maxColumns),
  remove: z.array(z.string().max(CATALOGUE_LIMITS.maxLabelChars)).max(CATALOGUE_LIMITS.maxColumns),
  confirmRemove: z.boolean(),
});

/**
 * Rewrites every row of the bot after its columns changed: the removed keys leave the data and the text
 * searched is built again from the columns that are searchable now. Rows that come out the same are not written.
 */
async function rewriteRows(tx: Executor, botId: string, columns: readonly CatalogueColumn[], removed: ReadonlySet<string>): Promise<void> {
  const searchable = columns.filter((column) => column.searchable).map((column) => column.key);
  let after: string | undefined;
  for (;;) {
    const batch = await tx
      .select({ id: catRows.id, ref: catRows.ref, refNorm: catRows.refNorm, data: catRows.data, searchText: catRows.searchText })
      .from(catRows)
      .where(and(eq(catRows.botId, botId), after === undefined ? undefined : sql`${catRows.id} > ${after}::uuid`))
      .orderBy(asc(catRows.id))
      .limit(WRITE_BATCH);
    const last = batch.at(-1);
    if (!last) return;
    after = last.id;
    const changed = [];
    for (const row of batch) {
      const data = Object.fromEntries(Object.entries(row.data).filter(([key]) => !removed.has(key)));
      const searchText = searchTextOf(data, searchable);
      if (searchText === row.searchText && Object.keys(data).length === Object.keys(row.data).length) continue;
      changed.push({ id: row.id, ref: row.ref, refNorm: row.refNorm, refCompact: compactRef(row.ref), data, contentHash: contentHash(data), searchText });
    }
    await updateRows(tx, botId, changed);
  }
}

/**
 * Labels and flags of every current column, in the order to keep, plus the keys to remove. Field errors:
 * `label.<key>` → `required` | `too_long`; `remove` → `confirm_required` | `ref_column` | `invalid`.
 * ConflictError("columns_changed") when `columns` does not list exactly the current keys.
 * The reference column stays agent-visible and searchable. Changing nothing records nothing.
 */
export async function updateColumns(
  scope: Scope,
  input: {
    botId: string;
    columns: Array<{ key: string; label: string; agentVisible: boolean; searchable: boolean }>;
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

    const textChanges = removed.length > 0 || searchableKeys(columns) !== searchableKeys(catalogue.columns);
    await touchCatalogue(tx, botId, { columns });
    if (textChanges) await rewriteRows(tx, botId, columns, new Set(removed));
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
    await touchCatalogue(tx, botId, { agentEnabled: wanted });
    await record(
      actorOf(scope),
      subject(botId, owner.clientId),
      { action: wanted ? "catalogue.agent_enable" : "catalogue.agent_disable", fields: ["agentEnabled"] },
      tx,
    );
  });
}
