import { and, asc, count, eq, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { ownerOf } from "@/cores/bots";
import { containsPattern, safeErrorCode, type Executor } from "@/platform/db";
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
 * The words `cat_words` keeps of the searched texts `texts` (a column, or an array of texts): the words of 3 or more
 * characters at the start of each, split at spaces as a query is, without the punctuation at their edges, the references
 * among them and without the bare numbers. The last word is left out when the cut at `HEAD_CHARS` split it, so
 * «estancia» does not become a word «estanc»; rows are still matched against the whole start (`searchHead`).
 */
function wordsOf(texts: SQL): SQL {
  const head = sql`left(s.text, ${sql.raw(String(HEAD_CHARS))})`;
  const whole = sql`case when substr(s.text, ${sql.raw(String(HEAD_CHARS + 1))}, 1) ~ '[^[:space:]]' then regexp_replace(${head}, '[^[:space:]]*$', '') else ${head} end`;
  return sql`select distinct w as word from (
      select regexp_replace(t, ${WORD_EDGES}, '', 'g') as w from ${texts}, regexp_split_to_table(${whole}, '[[:space:]]+') as t) as words
    where char_length(w) >= ${sql.raw(String(MIN_FUZZY_CHARS))} and w !~ '^[0-9]+$'`;
}

/**
 * Brings the bot's `cat_words` up to all its rows, in one statement: only the words no row has any more are deleted and
 * only the new ones inserted, so a write that changes no word writes nothing there. It reads every row of the bot: about
 * 40 µs a row (CAT-D9), for imports and changes of columns; one row's write goes through `syncRowWords`. The caller sets
 * `words_version`.
 */
export async function refreshWords(tx: Executor, botId: string): Promise<void> {
  await tx.execute(sql`with fresh as (${wordsOf(sql`(select ${catRows.searchText} as text from ${catRows} where ${catRows.botId} = ${botId}::uuid) as s`)}),
    gone as (
      delete from ${catWords} as old where old.bot_id = ${botId}::uuid and not exists (select 1 from fresh where fresh.word = old.word))
    insert into ${catWords} (bot_id, word) select ${botId}::uuid, word from fresh on conflict do nothing`);
}

/** Texts as the rows `wordsOf` reads, aliased `s(text)`; never an empty array, which would need a type. */
const texts = (values: readonly string[]) => sql`unnest(${sql.raw("array[")}${sql.join([sql`''`, ...values.map((value) => sql`${value}`)], sql`, `)}${sql.raw("]::text[]")}) as s(text)`;

/** The searched texts of the rows one write changed: what they were and what they are (a deleted row has no after). */
export interface RowWords {
  before: string[];
  after: string[];
}

/**
 * Brings `cat_words` up to a write of a few rows without reading the others: adds their new words, and deletes the old
 * ones that no row of the bot holds any more at its start, as a substring (`like`, through the index of the start). A
 * word still inside another one («lamp» in «lampara») is kept: an extra word only adds a candidate a typo may stand for,
 * and the next import or change of columns drops it.
 */
async function syncRowWords(tx: Executor, botId: string, { before, after }: RowWords): Promise<void> {
  const removed = await tx.execute<{ word: string }>(sql`with added as (insert into ${catWords} (bot_id, word)
      select ${botId}::uuid, word from (${wordsOf(texts(after))}) as a on conflict do nothing)
    ${wordsOf(texts(before))} except ${wordsOf(texts(after))}`);
  // One statement a word, with its own pattern: a pattern built in the statement from a column («'%' || word || '%'») is
  // not one the planner can take to the index, and a scan of 100,000 rows took half a second.
  for (const { word } of removed) {
    await tx.execute(sql`delete from ${catWords} where ${catWords.botId} = ${botId}::uuid and ${catWords.word} = ${word}
      and not exists (select 1 from ${catRows} where ${catRows.botId} = ${botId}::uuid and ${searchHead} like ${containsPattern(word)})`);
  }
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

/** The owner of a bot for a client credential (ING-D6): another client's bot is null, like a missing or malformed one. */
export async function visibleOwnerOf(clientId: string, botId: string): Promise<{ clientId: string } | null> {
  if (!isUuid(botId)) return null;
  const owner = await ownerOf(botId);
  if (owner === null || owner.clientId !== clientId) return null;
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

/** A version of the rows' derived data after a write that leaves the other rows alone: it follows the version only if it was up to date. */
const keepsUp = (column: AnyPgColumn) => sql`case when ${column} = ${catCatalogues.version} then ${catCatalogues.version} + 1 else ${column} end`;

/**
 * Raises the version of a write, once its rows are written, and brings the words up to them. `words`: `"all"` reads them
 * again from every row; `"unchanged"` says no row's searched text changed (columns renamed, hidden or listed in the same
 * searched order); or the rows' texts before and after a write of a few rows. Only `"all"` makes words that were behind
 * current: otherwise they stay current only if they were, and a catalogue the startup job has not reached yet keeps
 * waiting for it. The prices are the same: a write derives its own rows, and the others may be waiting for that job.
 */
export async function touchCatalogue(
  tx: Executor,
  botId: string,
  patch: Partial<Pick<CatalogueRecord, "columns" | "refKey" | "lastImportAt">> = {},
  { words = "all" }: { words?: "all" | "unchanged" | RowWords } = {},
): Promise<void> {
  await tx
    .update(catCatalogues)
    .set({
      ...patch,
      priceVersion: keepsUp(catCatalogues.priceVersion),
      version: sql`${catCatalogues.version} + 1`,
      derivedVersion: sql`${catCatalogues.version} + 1`,
      wordsVersion:
        words === "all"
          ? sql`${catCatalogues.version} + 1`
          : keepsUp(catCatalogues.wordsVersion),
      updatedAt: sql`now()`,
    })
    .where(eq(catCatalogues.botId, botId));
  // Every write of rows comes through here once they are written, so the words a typo is compared with follow them.
  if (words === "all") await refreshWords(tx, botId);
  else if (words !== "unchanged") await syncRowWords(tx, botId, words);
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
