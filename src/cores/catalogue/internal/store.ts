import { and, asc, count, eq, sql } from "drizzle-orm";

import { ownerOf } from "@/cores/bots";
import { safeErrorCode, type Executor } from "@/platform/db";
import { ConflictError, isUuid, type Scope } from "@/platform/domain";

import type { RowWrite } from "./diff";
import { HEAD_CHARS, MIN_FUZZY_CHARS, WRITE_BATCH } from "./limits";
import { compactRef, contentHash, searchTextOf } from "./normalize";
import { derivedKeysOf, derivedOf } from "./roles";
import { searchKeys } from "./rules";
import type { Catalogue, CatalogueColumn, CatalogueRow } from "./types";
import { catCatalogues, catRows, catWords } from "../schema";

/** First key of the advisory lock every write of a bot's catalogue takes ("catalogue"). */
export const LOCK_NAMESPACE = 24_001;

export type CatalogueRecord = typeof catCatalogues.$inferSelect;

/**
 * The start of a row's searched text (see `HEAD_CHARS`), which the fuzzy matches rank by and compare with. Written as
 * `cat_rows_search_head_trgm_idx` indexes it, so a trigram operator over it (`<%`) goes through that index.
 */
export const searchHead = sql`left(${catRows.searchText}, ${sql.raw(String(HEAD_CHARS))})`;

/**
 * The punctuation at the edges of a word, which `cat_words` drops as `contentWords` does from a query's words. Written
 * out, not as «not a letter or digit», which a database with the C locale would say of every letter outside ASCII.
 */
const WORD_EDGES = "^[[:punct:]«»¿¡“”‘’…·–—]+|[[:punct:]«»¿¡“”‘’…·–—]+$";

/**
 * Rebuilds the bot's `cat_words`: the words of 3 or more characters at the start of its rows' searched text, split at
 * spaces as a query is, the references among them, without the bare numbers. About 30 µs a row (0.2 s for 7,000 rows
 * of 60 columns), in the write's own transaction. The caller sets `words_version`.
 */
export async function refreshWords(tx: Executor, botId: string): Promise<void> {
  await tx.delete(catWords).where(eq(catWords.botId, botId));
  await tx.execute(sql`insert into ${catWords} (bot_id, word)
    select distinct bot_id, w from (
      select ${catRows.botId} as bot_id, regexp_replace(t, ${WORD_EDGES}, '', 'g') as w
      from ${catRows}, regexp_split_to_table(${searchHead}, '[[:space:]]+') as t
      where ${catRows.botId} = ${botId}::uuid) as words
    where char_length(w) >= ${sql.raw(String(MIN_FUZZY_CHARS))} and w !~ '^[0-9]+$'`);
}

/**
 * The bot's client when the scope can see the bot, else null: unknown, malformed and another
 * client's bot are the same answer. `bots.ownerOf` reads another core's table, so it runs outside
 * the caller's transaction; a bot never changes client nor goes away.
 */
export async function visibleOwner(scope: Scope, botId: string): Promise<{ clientId: string } | null> {
  if (!isUuid(botId)) return null;
  const owner = await ownerOf(botId);
  if (owner === null || (scope.kind === "client" && owner.clientId !== scope.clientId)) return null;
  return owner;
}

/** How long a command waits for the bot's lock before it gives up; a test shortens it. */
export const lockWait = { ms: 5_000 };

/**
 * Serialises every write of one bot's catalogue until the transaction ends. The key ignores case, as a uuid does.
 * Waits `lockWait.ms` at most: a long import holds the lock for minutes, and an edit that waited for it would hold a
 * connection of the pool the whole time (CAT-D17). The wait ends in ConflictError("catalogue_busy"), and the limit is lifted
 * once the lock is held, so the statements of the transaction itself never time out on it.
 */
export async function lockBot(tx: Executor, botId: string): Promise<void> {
  await tx.execute(sql`select set_config('lock_timeout', ${`${lockWait.ms}ms`}, true)`);
  try {
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_NAMESPACE}::int, hashtext(lower(${botId})))`);
  } catch (error) {
    // lock_not_available
    if (safeErrorCode(error) === "55P03") throw new ConflictError("catalogue_busy");
    throw error;
  }
  await tx.execute(sql`select set_config('lock_timeout', '0', true)`);
}

/** The catalogue record of the bot, created empty (version 0) if there is none yet. Call it holding the lock. */
export async function ensureCatalogue(tx: Executor, botId: string, clientId: string): Promise<CatalogueRecord> {
  await tx.insert(catCatalogues).values({ botId, clientId }).onConflictDoNothing();
  const [record] = await tx.select().from(catCatalogues).where(eq(catCatalogues.botId, botId));
  if (!record) throw new Error("catalogue record missing after insert");
  return record;
}

export async function readCatalogueRecord(db: Executor, botId: string): Promise<CatalogueRecord | null> {
  const [record] = await db.select().from(catCatalogues).where(eq(catCatalogues.botId, botId));
  return record ?? null;
}

export async function countRows(db: Executor, botId: string): Promise<number> {
  const [row] = await db.select({ total: count() }).from(catRows).where(eq(catRows.botId, botId));
  return row?.total ?? 0;
}

/** What `data` of a row weighs against the catalogue's size limit (see `storedBytes`). */
export const dataBytesColumn = sql<number>`octet_length(${catRows.data}::text)`;

/** The catalogue's size: an aggregate, so nothing is loaded (about 90 ms for 50,000 rows and 70 MB). */
export async function catalogueBytes(db: Executor, botId: string): Promise<number> {
  const [row] = await db.select({ total: sql<number>`coalesce(sum(${dataBytesColumn}), 0)`.mapWith(Number) }).from(catRows).where(eq(catRows.botId, botId));
  return row?.total ?? 0;
}

/** What a bot without catalogue record looks like to readers. */
export function toCatalogue(botId: string, clientId: string, record: CatalogueRecord | null, rowCount: number): Catalogue {
  return {
    botId,
    clientId,
    columns: record?.columns ?? [],
    refKey: record?.refKey ?? null,
    rowCount,
    version: record?.version ?? 0,
    agentEnabled: record?.agentEnabled ?? true,
    lastImportAt: record?.lastImportAt ?? null,
  };
}

/** Raises the version and applies `patch`: the last step of every write. */
export async function touchCatalogue(
  tx: Executor,
  botId: string,
  patch: Partial<Pick<CatalogueRecord, "columns" | "refKey" | "lastImportAt">> = {},
): Promise<void> {
  await tx
    .update(catCatalogues)
    // Every write keeps its rows' derived values and words right, so both versions follow the version (CAT-D19, CAT-D9).
    .set({
      ...patch,
      version: sql`${catCatalogues.version} + 1`,
      derivedVersion: sql`${catCatalogues.version} + 1`,
      wordsVersion: sql`${catCatalogues.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(catCatalogues.botId, botId));
  // Every write of rows comes through here once they are written, so the words a typo is compared with follow them.
  await refreshWords(tx, botId);
}

export function toRow(row: Pick<typeof catRows.$inferSelect, "id" | "botId" | "ref" | "data" | "updatedAt">): CatalogueRow {
  return { id: row.id, botId: row.botId, ref: row.ref, values: row.data, updatedAt: row.updatedAt };
}

function chunks<T>(items: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let at = 0; at < items.length; at += WRITE_BATCH) result.push(items.slice(at, at + WRITE_BATCH));
  return result;
}

const values = (botId: string, row: RowWrite & { id?: string }) => ({ botId, ...row });

export async function insertRows(tx: Executor, botId: string, rows: readonly RowWrite[]): Promise<void> {
  for (const batch of chunks(rows)) await tx.insert(catRows).values(batch.map((row) => values(botId, row)));
}

/**
 * Rewrites rows by id, reference included: the caller has checked that the normalised reference is not
 * another row's (a row edit) or is the row's own (an import, a column rewrite).
 */
export async function updateRows(tx: Executor, botId: string, rows: ReadonlyArray<RowWrite & { id: string }>): Promise<void> {
  for (const batch of chunks(rows)) {
    await tx
      .insert(catRows)
      .values(batch.map((row) => values(botId, row)))
      .onConflictDoUpdate({
        target: catRows.id,
        set: {
          ref: sql`excluded.ref`,
          refNorm: sql`excluded.ref_norm`,
          refCompact: sql`excluded.ref_compact`,
          data: sql`excluded.data`,
          contentHash: sql`excluded.content_hash`,
          searchText: sql`excluded.search_text`,
          price: sql`excluded.price`,
          categoryNorm: sql`excluded.category_norm`,
          updatedAt: sql`now()`,
        },
      });
  }
}

/**
 * Rewrites every row of the bot after its columns changed: the removed keys leave the data, and the text
 * searched, the price and the category are built again from the columns as they are now. Rows that
 * come out the same are not written.
 */
export async function rewriteRows(tx: Executor, botId: string, columns: readonly CatalogueColumn[], removed: ReadonlySet<string>): Promise<void> {
  const keys = searchKeys(columns);
  const derived = derivedKeysOf(columns);
  let after: string | undefined;
  for (;;) {
    const batch = await tx
      .select({ id: catRows.id, ref: catRows.ref, refNorm: catRows.refNorm, data: catRows.data, searchText: catRows.searchText, price: catRows.price, categoryNorm: catRows.categoryNorm })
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
      const searchText = searchTextOf(data, keys);
      const { price, categoryNorm } = derivedOf(data, derived);
      const samePrice = price === null ? row.price === null : row.price !== null && Number(row.price) === Number(price);
      if (searchText === row.searchText && samePrice && categoryNorm === row.categoryNorm && Object.keys(data).length === Object.keys(row.data).length) continue;
      changed.push({ id: row.id, ref: row.ref, refNorm: row.refNorm, refCompact: compactRef(row.ref), data, contentHash: contentHash(data), searchText, price, categoryNorm });
    }
    await updateRows(tx, botId, changed);
  }
}
