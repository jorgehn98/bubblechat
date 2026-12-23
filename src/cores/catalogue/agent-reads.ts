import { eq, inArray, sql, type SQL } from "drizzle-orm";

import { containsPattern, getDb, safeErrorCode, type Executor } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { record } from "@/platform/events";
import { ownerOf } from "@/cores/bots";

import { MIN_FUZZY_CHARS, SEARCH_STATEMENT_TIMEOUT_MS, SIMILARITY, WORD_SIMILARITY, WORD_TYPO_SIMILARITY } from "./internal/limits";
import { guessLanguage, type CatalogueLanguage } from "./internal/language";
import { cleanText, compactRef, contentWords, foldText, normalizeRef, queryTerms, type QueryTerm } from "./internal/normalize";
import { effectiveColumns, roleKey } from "./internal/roles";
import { countRows, readCatalogueRecord, searchHead } from "./internal/store";
import type { CatalogueColumn, ColumnRole } from "./internal/types";
import { catRows, catWords } from "./schema";

// Reads for `agent`, which runs a widget turn with no panel session: like `bots.agentConfig` (BOT-D8)
// they take a bot id and no Scope. The widget reaches them only with a bot the server already
// authorised, and the agent offers them only when `agentStatus` says the bot has a catalogue in use.

/** Rows of a page of a search, by default and at most: the next pages are asked for with an offset, so neither caps what the model may read. */
const PAGE_SIZE = 20;
const MAX_PAGE = 50;
// The longest a cell can be (CAT-D16): in practice a value is given whole.
const MAX_VALUE_CHARS = 5_000;
/** Candidates each tier of a search may bring, or the rows up to the page asked for and one more; `total` counts them, so it is a lower bound above this. */
const CANDIDATES = 100;
/** With a price order, the share of a scored tier's best score its candidates keep (`Tier.minShare`). */
const PRICE_ORDER_MIN_SHARE = 0.5;
/** Categories in the facets of a search, the commonest among the matches. */
const FACET_CATEGORIES = 10;
/**
 * Categories in the facets of a listing (no query): all of them, so «what do you sell?» has a whole answer. A catalogue
 * has a few hundred at most; past this, `facetsTruncated` says the list is partial.
 */
const LISTING_FACET_CATEGORIES = 200;
const MAX_QUERY_CHARS = 200;
const MAX_WORDS = 8;
const SUGGESTIONS = 3;
/** Words of the catalogue a typo may stand for, the closest ones: a short word is close to many. */
const TYPO_WORDS = 5;
/** Rows whose text the language of the catalogue is guessed from. */
const LANGUAGE_SAMPLE_ROWS = 10;

/** One row as the model sees it: agent-visible columns (only the listed ones in a search), keyed by label, values whole (5,000 characters at most, the longest a cell can be). */
export interface AgentCatalogueRow {
  ref: string;
  values: Record<string, string>;
}

/** The columns the agent may see, with the name each goes by (its label, made unique). */
function visibleColumns(columns: readonly CatalogueColumn[]): Array<{ key: string; label: string }> {
  const used = new Set<string>();
  const visible: Array<{ key: string; label: string }> = [];
  for (const column of columns) {
    if (!column.agentVisible) continue;
    const label = used.has(column.label) ? `${column.label} (${column.key})` : column.label;
    used.add(label);
    visible.push({ key: column.key, label });
  }
  return visible;
}

/** The columns of a row in a search's list: the listed ones besides the reference column, whose value is the row's `ref` already. */
function listedColumns(columns: readonly CatalogueColumn[], refKey: string | null): Array<{ key: string; label: string }> {
  const listed = new Set(columns.filter((column) => column.inList && column.key !== refKey).map((column) => column.key));
  return visibleColumns(columns).filter((column) => listed.has(column.key));
}

function toAgentRow(row: { ref: string; data: unknown }, visible: ReadonlyArray<{ key: string; label: string }>): AgentCatalogueRow {
  const data = (typeof row.data === "string" ? JSON.parse(row.data) : row.data) as Record<string, string>;
  const values: Record<string, string> = {};
  for (const { key, label } of visible) {
    const value = Object.hasOwn(data, key) ? (data[key] ?? "") : "";
    if (value !== "") values[label] = value.slice(0, MAX_VALUE_CHARS).toWellFormed();
  }
  return { ref: row.ref, values };
}

/**
 * Null for a malformed or unknown bot; a bot that never had an import is enabled with no rows. `language` is a guess
 * (CAT-D6): the catalogue has no language setting, so it comes from the agent-visible labels and the first 10 rows by
 * reference (an index scan with the search's statement timeout), null when unclear, when the agent does not use the
 * catalogue or when that read fails: the language only words a hint, so it never fails the turn.
 */
export async function agentStatus(botId: string): Promise<{
  enabled: boolean;
  rowCount: number;
  /** The visible columns; `inList` ones are among the values of a search's rows, and a role says the search can filter by it (CAT-D19). */
  columns: Array<{ key: string; label: string; inList: boolean; role?: ColumnRole }>;
  language: CatalogueLanguage | null;
} | null> {
  if (!isUuid(botId)) return null;
  const db = getDb();
  const stored = await readCatalogueRecord(db, botId);
  if (!stored) return (await ownerOf(botId)) === null ? null : { enabled: true, rowCount: 0, columns: [], language: null };
  const effective = effectiveColumns(stored.columns, stored.refKey);
  const byKey = new Map(effective.map((column) => [column.key, column]));
  const columns = visibleColumns(effective).map(({ key, label }) => {
    const column = byKey.get(key);
    // The reference column is listed as every row's `ref`, not among its values.
    const inList = column?.inList === true && key !== stored.refKey;
    return { key, label, inList, ...(column?.role && roleKey(effective, column.role) === key ? { role: column.role } : {}) };
  });
  const [rowCount, sample] = await Promise.all([
    countRows(db, botId),
    stored.agentEnabled ? languageSample(botId) : null,
  ]);
  const texts = sample && [...columns.map(({ label }) => label), ...sample.flatMap((row) => Object.values(toAgentRow(row, columns).values))];
  return { enabled: stored.agentEnabled, rowCount, columns, language: texts && guessLanguage(texts) };
}

/** The first rows by reference, or null when the read fails or runs over the search's timeout (only the code is logged). */
async function languageSample(botId: string): Promise<Array<{ ref: string; data: unknown }> | null> {
  try {
    return await getDb().transaction(async (tx) => {
      await tx.execute(sql`select set_config('statement_timeout', ${String(SEARCH_STATEMENT_TIMEOUT_MS)}, true)`);
      return tx.select({ ref: catRows.ref, data: catRows.data }).from(catRows).where(eq(catRows.botId, botId)).orderBy(catRows.refNorm).limit(LANGUAGE_SAMPLE_ROWS);
    });
  } catch (error) {
    console.error(`Catalogue language sample of bot ${botId} failed: ${safeErrorCode(error)}`);
    return null;
  }
}

interface Tier {
  where: SQL;
  score: SQL;
  /** Over the tier's own columns, aliased `c`: `c.score`, `c.ref_norm`, `c.ref_compact`, `c.id`. */
  order: SQL;
  /**
   * Runs only when the first `after` tiers found nothing: the text tiers wait for the exact reference ones (an exact
   * reference is the answer, and the rows that mention it only noise), and for all the reference ones when no word of
   * the query occurs in the catalogue (a partial reference is then the answer, and a typo scan would only cost).
   */
  after?: number;
  /**
   * With a price order, a scored tier keeps only its candidates within this share of its best score: they are chosen
   * by score, and only then ordered by price, so «the cheapest» is the cheapest of the rows that match best and not of
   * every row that holds one common word (CAT-D19).
   */
  minShare?: number;
}

/**
 * The candidates of a tier, as a CTE. `where` goes inside its own parentheses: `sql.join` adds none, so a tier
 * whose predicate has an `or` would otherwise escape the bot filter and the guard (it is what leaked a bot's
 * rows to another). A tier only runs when the tiers before it found fewer than `wanted` rows between them, and
 * when the tiers it waits for (`after`) found none: the guard is a one-time filter, so the scan of a later tier is
 * skipped, not just emptied.
 */
function candidatesOf(
  index: number,
  tier: Tier,
  { botId, wanted, cap, filter }: { botId: string; wanted: number; cap: number | null; filter: SQL | null },
): SQL {
  const before = Array.from({ length: index }, (_, previous) => sql`select id from ${sql.raw(`t${previous + 1}`)}`);
  const conditions = index === 0 ? [] : [sql`(select count(distinct id) from (${sql.join(before, sql` union all `)}) as seen) < ${sql.raw(String(wanted))}`];
  for (let earlier = 0; earlier < (tier.after ?? 0); earlier++) conditions.push(sql`not exists (select 1 from ${sql.raw(`t${earlier + 1}`)})`);
  const guard = conditions.length === 0 ? sql`true` : sql.join(conditions, sql` and `);
  // Neither the reference as written nor `data` travel with the candidates: only the rows of the page are read whole.
  return sql`${sql.raw(`t${index + 1}`)} as materialized (
    select d.id, d.ref_norm, d.ref_compact, d.price, d.category_norm, d.tier, d.score from (
      select c.*, max(c.score) over () as top from (
        select ${catRows.id} as id, ${catRows.refNorm} as ref_norm, ${catRows.refCompact} as ref_compact,
          ${catRows.price} as price, ${catRows.categoryNorm} as category_norm, ${sql.raw(String(index + 1))}::int as tier, (${tier.score})::real as score
        from ${catRows}
        where ${guard} and ${catRows.botId} = ${botId}::uuid and (${tier.where})${filter ? sql` and ${filter}` : sql``}
      ) as c
      order by ${tier.order}${cap === null ? sql`` : sql` limit ${sql.raw(String(cap))}`}
    ) as d${tier.minShare === undefined ? sql`` : sql` where d.score >= d.top * ${sql.raw(String(tier.minShare))}`})`;
}

/** The CTE of the i-th tier. */
const tierName = (index: number) => sql.raw(`t${index + 1}`);

/** A row contains a query word, in either spelling of a quantity. */
function containsTerm({ joined, split }: QueryTerm): SQL {
  return joined === split
    ? sql`${catRows.searchText} like ${containsPattern(joined)}`
    : sql`(${catRows.searchText} like ${containsPattern(joined)} or ${catRows.searchText} like ${containsPattern(split)})`;
}

/** The start of a row's text holds a word of the catalogue, through the trigram index of that start. */
const holds = (word: string) => sql`${searchHead} like ${containsPattern(word)}`;

/** A number of the application as a literal of the statement (a weight, never text of the visitor). */
const real = (value: number) => sql.raw(`${value.toFixed(6)}::real`);

/**
 * The word-by-word tier (CAT-D9): a row is a candidate when it contains any word of the query, and scores the sum of
 * the weights of the words it contains. A word weighs ln((N + 1) / (df + 1)), N being the bot's rows and df the rows
 * that contain it (counted before, `wordCounts`), so a word almost every row has («led», «negro») barely counts and a
 * rare one decides. A word that no row contains is taken as a typo of the words of the catalogue close to it (word
 * similarity ≥ 0.5, found in `cat_words` with the counts): a row that holds one at the start of its text scores the
 * word's weight times the best similarity it holds. With some word in the catalogue, only the rows that contain one are
 * read; with none, the rows that hold a close word, all through trigram indexes. Null when there is nothing to look for:
 * no word is in the catalogue nor close to one of its words.
 */
function wordTier(terms: readonly QueryTerm[], counts: WordCounts): Omit<Tier, "order"> | null {
  const weightOf = (df: number) => Math.log((counts.rows + 1) / (df + 1));
  const known = terms.flatMap((term, i) => ((counts.df[i] ?? 0) > 0 ? [{ term, weight: weightOf(counts.df[i] ?? 0) }] : []));
  const typos = terms.flatMap((_, i) => ((counts.df[i] ?? 0) === 0 && (counts.close[i]?.length ?? 0) > 0 ? [{ close: counts.close[i] ?? [], weight: weightOf(0) }] : []));
  const scores = [
    ...known.map(({ term, weight }) => sql`${real(weight)} * (${containsTerm(term)})::int`),
    ...typos.map(({ close, weight }) => {
      const each = close.map(({ word, similarity }) => sql`case when ${holds(word)} then ${real(similarity)} else 0 end`);
      return sql`${real(weight)} * ${each.length === 1 ? each[0] : sql`greatest(${sql.join(each, sql`, `)})`}`;
    }),
  ];
  if (scores.length === 0) return null;
  const where =
    known.length > 0
      ? sql.join(known.map(({ term }) => containsTerm(term)), sql` or `)
      : sql.join(typos.flatMap(({ close }) => close.map(({ word }) => holds(word))), sql` or `);
  return { where, score: sql.join(scores, sql` + `) };
}

/** A word of the catalogue close to a word of the query that no row contains, and how close (word similarity). */
interface CloseWord {
  word: string;
  similarity: number;
}

/** The bot's rows and, for each word of a query, how many contain it and the catalogue's words close to it. */
interface WordCounts {
  rows: number;
  df: number[];
  /** Only for the words no row contains: the closest words of `cat_words`, best first. */
  close: CloseWord[][];
}

/**
 * The closest words of the bot's `cat_words` to a word of the query, through their trigram index (`<%` at the 0.4
 * `search` sets, below the typo's 0.5). Word similarity often ties (the word inside a longer one scores like the word
 * itself), so the plain similarity of the whole words breaks the ties. A word without digits is not taken as a typo of
 * one with them: a catalogue's references («lamp-001», «lamp-002»…) are close to «lampra» as «lámpara» is, and would
 * fill the places.
 */
function closeWords(botId: string, term: QueryTerm): SQL {
  const word = catWords.word;
  return sql`(select jsonb_agg(jsonb_build_object('word', c.word, 'similarity', c.s) order by c.s desc, c.whole desc, c.word) from (
    select ${word} as word, word_similarity(${term.joined}, ${word}) as s, similarity(${term.joined}, ${word}) as whole from ${catWords}
    where ${catWords.botId} = ${botId}::uuid and ${term.joined} <% ${word} and word_similarity(${term.joined}, ${word}) >= ${sql.raw(WORD_TYPO_SIMILARITY)}
      ${/\d/.test(term.joined) ? sql`` : sql`and ${word} !~ '[0-9]'`}
    order by s desc, whole desc, word limit ${sql.raw(String(TYPO_WORDS))}) as c)`;
}

/**
 * One statement: every count goes through an index (the bot's references, the trigrams of the searched text), and the
 * close words of the words no row contains (a CASE only runs the subquery of the branch it takes; OFFSET 0 keeps the
 * counts a subquery of their own, or they would be pulled up and counted again in each CASE).
 */
async function wordCounts(tx: Executor, botId: string, terms: readonly QueryTerm[]): Promise<WordCounts> {
  const ofBot = sql`${catRows.botId} = ${botId}::uuid`;
  const [row] = await tx.execute<Record<string, number | CloseWord[] | null>>(sql`select k.*, ${sql.join(
    terms.map((term, i) => sql`case when k.${sql.raw(`df${i}`)} = 0 then ${closeWords(botId, term)} end as ${sql.raw(`close${i}`)}`),
    sql`, `,
  )} from (select
    (select count(*) from ${catRows} where ${ofBot})::int as n,
    ${sql.join(
      terms.map((term, i) => sql`(select count(*) from ${catRows} where ${ofBot} and ${containsTerm(term)})::int as ${sql.raw(`df${i}`)}`),
      sql`, `,
    )} offset 0) as k`);
  const df = terms.map((_, i) => Number(row?.[`df${i}`] ?? 0));
  const close = terms.map((_, i) => (row?.[`close${i}`] as CloseWord[] | null) ?? []);
  return { rows: Number(row?.n ?? 0), df, close };
}

/**
 * Logs a read of the agent that failed, its statement timeout (57014) included, and records it as
 * `catalogue.search_failed`. Answers its code, the only thing that leaves: the driver's error carries the query and its
 * parameters, which are the visitor's words. The tool's failure only goes to the conversation's log, so without the
 * event an operator would not see a search that keeps failing (CAT-D11).
 */
async function recordFailedRead(read: "search" | "lookup", botId: string, clientId: string, error: unknown): Promise<string> {
  const errorCode = safeErrorCode(error);
  console.error(`Catalogue ${read} of bot ${botId} failed: ${errorCode}`);
  await record({ level: "warn", code: "catalogue.search_failed", clientId, subjectType: "bot", subjectId: botId, data: { read, errorCode } });
  return errorCode;
}

export type CatalogueSort = "relevance" | "price_asc" | "price_desc";

export interface CatalogueSearchOptions {
  /** Rows of the page: 20 by default, 50 at most. */
  limit?: number;
  /** Rows of the result to skip, for the next pages. */
  offset?: number;
  /** Only rows with a price (read from the price column, CAT-D19) within these bounds. */
  minPrice?: number;
  maxPrice?: number;
  /** Only rows whose category contains this text, folded. */
  category?: string;
  sort?: CatalogueSort;
  /** Replaces `SEARCH_STATEMENT_TIMEOUT_MS`; tests shorten it. */
  statementTimeoutMs?: number;
  /** The caller's own limit (the agent's tool call): once it fires nothing is read, and the answer is empty. */
  abortSignal?: AbortSignal;
}

export interface CatalogueSearchResult {
  /** The rows that match. Exact for a listing without query; for a query, the candidates of the tiers that ran. */
  total: number;
  /**
   * Set when more rows may match than `total` says: a tier brought as many candidates as it may, or a later tier did not
   * run because the earlier ones found more rows than the page holds. A later page can then count more.
   */
  totalIsMinimum?: true;
  /** Another page follows (`offset` + the rows of this one). */
  hasMore: boolean;
  /** Each row by its reference and its listed columns only; `getByRefs` gives every visible column. */
  rows: AgentCatalogueRow[];
  /**
   * Over the rows this search found (the candidates of the tiers that ran, which are all the matches unless
   * `totalIsMinimum`), when the catalogue has a category or a price column: the commonest categories (10 at most, or
   * 200 in a listing, which is every one of them in practice) and the price range, left out when a tier was capped,
   * since it would claim bounds of rows that were not read.
   */
  facets?: { categories?: Array<{ value: string; rows: number }>; price?: { min: number; max: number } | null };
  /** Set when the rows found have more categories than the facets list. */
  facetsTruncated?: true;
  /** When nothing matched: the words of the query that no row contains. */
  missingWords?: string[];
}

const toNumber = (value: unknown, fallback: number) => {
  const number = Math.trunc(Number(value ?? fallback));
  return Number.isFinite(number) ? number : fallback;
};
const finitePrice = (value: number | undefined) => (value !== undefined && Number.isFinite(value) ? value : undefined);

/**
 * Tiered search in one query (CAT-D9): the tiers are in order, a row counts once at its best tier, and every tier is
 * capped. 1 reference equals the query, 2 its letters and digits equal, 3 the reference starts with them, 4 it contains
 * them, 5 the searchable text contains every word of the query, 6 it contains some of them, weighted by how rare each
 * is in the bot's catalogue and forgiving a typo per word, 7 the start of the searchable text is trigram-close to the
 * whole query (word similarity ≥ 0.4), only when some word of the query is in the catalogue and some is not. The words
 * are the query's content words: stop words and punctuation at the edges are dropped. A tier only runs while the ones
 * before it have not found more rows than the page holds, and tiers 4 to 7 only when no reference equals the query, so an
 * exact reference never pays for the text tiers. A query under 3 characters
 * only uses tiers 1 to 3, and an empty one lists the catalogue (by id, an order that says nothing, or by price). Rows
 * that tie go by reference in the reference tiers and by id in the others.
 *
 * The filters (price range, category) apply inside every tier, and `sort` by price orders each tier's candidates and
 * then the rows within a tier, so "the cheapest" are the cheapest of the best tier. Answers a page of rows with their
 * listed columns (CAT-D19), the total, whether more follow, the facets of the matches and, when nothing matched, the
 * words of the query that no row contains.
 */
export async function search(botId: string, query: string, options: CatalogueSearchOptions = {}): Promise<CatalogueSearchResult> {
  const none = { total: 0, hasMore: false, rows: [] };
  if (!isUuid(botId) || options.abortSignal?.aborted) return none;
  const text = cleanText(query).slice(0, MAX_QUERY_CHARS);
  const norm = normalizeRef(text);
  const compact = compactRef(text);
  const folded = foldText(text);
  // A query that is only combining marks folds to nothing: there is nothing to look for. An empty one lists.
  if (norm !== "" && folded === "") return none;
  const limit = Math.min(MAX_PAGE, Math.max(1, toNumber(options.limit, PAGE_SIZE)));
  const offset = Math.max(0, toNumber(options.offset, 0));
  // One row more than the page: it is what tells whether another page follows when the first tiers fill this one exactly.
  const wanted = offset + limit + 1;

  const db = getDb();
  const stored = await readCatalogueRecord(db, botId);
  // Nobody will read the answer once the caller has given up, so the query does not start. One already running is
  // bounded by its statement timeout: the driver's `cancel()` is not reachable through drizzle.
  if (!stored || options.abortSignal?.aborted) return none;
  const columns = effectiveColumns(stored.columns, stored.refKey);
  const categoryKey = roleKey(columns, "category");
  const hasPrice = roleKey(columns, "price") !== undefined;

  const filters: SQL[] = [];
  const minPrice = finitePrice(options.minPrice);
  const maxPrice = finitePrice(options.maxPrice);
  if (minPrice !== undefined) filters.push(sql`${catRows.price} >= ${String(minPrice)}::numeric`);
  if (maxPrice !== undefined) filters.push(sql`${catRows.price} <= ${String(maxPrice)}::numeric`);
  const category = foldText(cleanText(options.category ?? "").slice(0, MAX_QUERY_CHARS));
  if (category !== "") filters.push(sql`${catRows.categoryNorm} like ${containsPattern(category)}`);
  const sort = options.sort ?? "relevance";
  const byPrice = sort === "relevance" ? null : sql.raw(sort === "price_asc" ? "asc" : "desc");
  // Ties go by id, a random uuid: an order that says nothing (by reference, the first pages of many equal rows were all
  // of one brand, and a model took them for the whole).
  const ranked = (relevance: SQL) => (byPrice ? sql`c.price ${byPrice} nulls last, c.id` : relevance);

  const byLength = ranked(sql`char_length(c.ref_compact), c.ref_norm`);
  const tiers: Tier[] = [];
  let exactTiers = 0;
  let terms: QueryTerm[] = [];
  let allTerms: QueryTerm[] = [];
  if (norm === "") {
    tiers.push({ where: sql`true`, score: sql`0`, order: ranked(sql`c.id`) });
  } else {
    tiers.push({ where: sql`${catRows.refNorm} = ${norm}`, score: sql`0`, order: sql`c.id` });
    if (compact !== "") {
      tiers.push({ where: sql`${catRows.refCompact} = ${compact}`, score: sql`0`, order: sql`c.ref_norm` });
      tiers.push({ where: sql`${catRows.refCompact} like ${`${compact}%`}`, score: sql`0`, order: byLength });
    }
    exactTiers = compact === "" ? 1 : 2;
    const fuzzy = norm.length >= MIN_FUZZY_CHARS;
    if (fuzzy && compact.length >= MIN_FUZZY_CHARS) {
      tiers.push({ where: sql`${catRows.refCompact} like ${containsPattern(compact)}`, score: sql`0`, order: byLength, after: exactTiers });
    }
    if (fuzzy) {
      allTerms = queryTerms(contentWords(folded));
      // Only the LIKEs are capped: each is an extra condition to scan with, while the similarity compares the whole query once.
      terms = allTerms.slice(0, MAX_WORDS);
    }
  }
  const referenceTiers = tiers.length;

  /**
   * The text tiers, once it is known which words of the query the catalogue has. Every word first (only when every word
   * is in it), then some of them by how rare they are, then the whole query merely close to the start of a row: a row
   * with every word is a better answer than one with a few, and both than one that only looks like the query. The last
   * one only runs when some words are in the catalogue and some are not (a typo, words glued or split another way): with
   * every word in it the word tier has already brought every row that holds one, and with none the word tier has already
   * brought the rows that hold a word of the catalogue close to one of them, so the whole query could only add rows that
   * look like none of its words. When no word is in the catalogue they wait for all the reference tiers: a partial
   * reference is then the answer.
   */
  const textTiers = (counts: WordCounts): Tier[] => {
    // A quantity is stored as "15w" or as "15 w": both spellings of the whole query are tried and the better one scores.
    const spellings = [...new Set([allTerms.map((term) => term.joined).join(" "), allTerms.map((term) => term.split).join(" ")])];
    const closeTo = sql`(${sql.join(spellings.map((spelling) => sql`${spelling} <% ${searchHead}`), sql` or `)})`;
    const headScore = sql`greatest(${sql.join(spellings.map((spelling) => sql`word_similarity(${spelling}, ${searchHead})`), sql`, `)})`;
    // Every row of the «every word» tier matches as well as the others, so a price order may choose its candidates; the
    // scored tiers choose theirs by score, with the price breaking ties (many rows share a score: every lamp holds the
    // same words), and keep the ones close to their best (`minShare`) for the price order.
    const byScore = sql`c.score desc, c.id`;
    const scored = byPrice ? { order: sql`c.score desc, c.price ${byPrice} nulls last, c.id`, minShare: PRICE_ORDER_MIN_SHARE } : { order: byScore };
    const anyKnown = counts.df.some((df) => df > 0);
    const byWord = wordTier(terms, counts);
    const allKnown = counts.df.every((df) => df > 0);
    const after = anyKnown ? exactTiers : referenceTiers;
    return [
      ...(allKnown ? [{ where: sql.join(terms.map(containsTerm), sql` and `), score: headScore, order: ranked(byScore), after }] : []),
      ...(byWord ? [{ ...byWord, ...scored, after }] : []),
      ...(allKnown || !anyKnown ? [] : [{ where: closeTo, score: headScore, ...scored, after }]),
    ];
  };
  const filter = filters.length === 0 ? null : sql.join(filters, sql` and `);
  // A listing has one tier and no cap: its total is exact and every page of it can be read.
  const cap = norm === "" ? null : Math.max(CANDIDATES, wanted);
  const facetCategories = norm === "" ? LISTING_FACET_CATEGORIES : FACET_CATEGORIES;

  const timeoutMs = String(options.statementTimeoutMs ?? SEARCH_STATEMENT_TIMEOUT_MS);
  // The rows of a reference tier go by reference; the others by id, as their candidates were chosen (`ranked`).
  const byReference = norm === "" ? 0 : referenceTiers;
  const tieBreak = sql`case when tier <= ${sql.raw(String(byReference))} then ref_norm end, id`;
  const finalOrder = byPrice ? sql`tier, price ${byPrice} nulls last, ${tieBreak}` : sql`tier, score desc, ${tieBreak}`;
  const answer = await db
    .transaction(async (tx) => {
      // Local to this transaction, so the pooled connection does not keep them.
      await tx.execute(sql`select set_config('pg_trgm.word_similarity_threshold', ${WORD_SIMILARITY}, true), set_config('statement_timeout', ${timeoutMs}, true)`);
      // Which words the catalogue has decides the text tiers: counted first, each through the trigram index.
      const counts = terms.length > 0 ? await wordCounts(tx, botId, terms) : null;
      if (counts) tiers.push(...textTiers(counts));
      const found = sql.join(tiers.map((_, index) => sql`select * from ${sql.raw(`t${index + 1}`)}`), sql` union all `);
      const ctes = tiers.map((tier, index) => candidatesOf(index, tier, { botId, wanted, cap, filter }));
      // A tier that brought as many candidates as it may, or a later tier that did not run because the ones before found
      // more than the page holds: either way more rows may match than were counted, and a later page can count more.
      const capped = cap === null ? sql`false` : sql.join(tiers.map((_, index) => sql`(select count(*) from ${tierName(index)}) >= ${sql.raw(String(cap))}`), sql` or `);
      const skipped =
        tiers.length < 2
          ? sql`false`
          : sql`(select count(distinct id) from (${sql.join(tiers.slice(0, -1).map((_, index) => sql`select id from ${tierName(index)}`), sql` union all `)}) as seen) >= ${sql.raw(String(wanted))}`;
      const [result] = await tx.execute<{
        total: string | number;
        capped: boolean;
        skipped: boolean;
        rows: Array<{ ref: string; data: unknown }> | null;
        categories: Array<{ value: string; rows: number }> | null;
        category_count: number;
        prices: { min: number | string; max: number | string } | null;
      }>(sql`
        with ${sql.join(ctes, sql`, `)},
        best as materialized (
          select distinct on (id) id, ref_norm, tier, score, price, category_norm
          from (${found}) as found
          order by id, tier, score desc),
        page as (select id, row_number() over (order by ${finalOrder}) as n from best order by ${finalOrder} limit ${sql.raw(String(limit))} offset ${sql.raw(String(offset))})
        select
          (select count(*) from best) as total,
          ${capped} as capped,
          ${skipped} as skipped,
          (select jsonb_agg(jsonb_build_object('ref', r.ref, 'data', r.data) order by p.n) from page p join ${catRows} r on r.id = p.id) as rows,
          ${
            categoryKey === undefined
              ? sql`null::jsonb`
              : // Grouped by the folded category, with the value as one row of the group writes it: only those rows' data is read.
                sql`(select jsonb_agg(jsonb_build_object('value', v.value, 'rows', f.rows) order by f.rows desc, v.value) from (
                  select category_norm, count(*)::int as rows, (array_agg(id))[1] as sample from best where category_norm is not null
                  group by category_norm order by rows desc, category_norm limit ${sql.raw(String(facetCategories))}) as f
                  cross join lateral (select r.data ->> ${categoryKey} as value from ${catRows} r where r.id = f.sample) as v)`
          } as categories,
          ${categoryKey === undefined ? sql`0` : sql`(select count(distinct category_norm) from best)`}::int as category_count,
          ${hasPrice ? sql`(select jsonb_build_object('min', min(price), 'max', max(price)) from best where price is not null)` : sql`null::jsonb`} as prices`);
      // When nothing matched, the words no row contains are the ones to change (a typo the word tier did not forgive, a word of another language).
      const missingWords = Number(result?.total ?? 0) > 0 || !counts ? undefined : terms.filter((_, i) => counts.df[i] === 0).map((term) => term.joined);
      return { result, missingWords };
    })
    .catch(async (error: unknown) => {
      // Thrown for the tool, which the model hears as `tool_failed`.
      throw new Error(`Catalogue search failed: ${await recordFailedRead("search", botId, stored.clientId, error)}`);
    });
  const { result, missingWords } = answer;
  const listed = listedColumns(columns, stored.refKey);
  const total = Number(result?.total ?? 0);
  const rows = (result?.rows ?? []).map((row) => toAgentRow(row, listed));
  const facets: NonNullable<CatalogueSearchResult["facets"]> = {};
  if (categoryKey !== undefined) facets.categories = result?.categories ?? [];
  // A capped tier left matches out: a price range of its candidates would claim bounds the catalogue does not have.
  if (hasPrice && !result?.capped) facets.price = result?.prices && result.prices.min !== null ? { min: Number(result.prices.min), max: Number(result.prices.max) } : null;
  return {
    total,
    ...(result?.capped || result?.skipped ? { totalIsMinimum: true as const } : {}),
    hasMore: offset + rows.length < total,
    rows,
    ...(total > 0 && Object.keys(facets).length > 0 ? { facets } : {}),
    ...(total > 0 && Number(result?.category_count ?? 0) > facetCategories ? { facetsTruncated: true as const } : {}),
    ...(missingWords && missingWords.length > 0 ? { missingWords } : {}),
  };
}

export type CatalogueItem = { reference: string } & (
  | { found: true; row: AgentCatalogueRow }
  | {
      found: false;
      suggestions: string[];
      /** The suggestions whose letters and digits contain the ones asked for (`4321` in `CS-4321`): likely the item meant. */
      containing: string[];
    }
);

/**
 * Rows by exact normalised reference, each with every column visible to the agent (CAT-D6: no value is cut) or only
 * the `columns` asked for, by label (`unknownColumns` names the labels that are none of them). A reference that is not
 * there gets up to 3 suggested references: first the ones whose letters and digits contain its own, then by trigram
 * similarity of them.
 */
export async function getByRefs(
  botId: string,
  references: readonly string[],
  { columns: wantedColumns, abortSignal }: { columns?: readonly string[]; /** Like `search`'s: once it fires nothing more is read, and the answer is empty. */ abortSignal?: AbortSignal } = {},
): Promise<{ items: CatalogueItem[]; unknownColumns?: string[] }> {
  if (!isUuid(botId) || abortSignal?.aborted) return { items: [] };
  const asked = references.map((reference) => {
    const text = cleanText(reference).slice(0, MAX_QUERY_CHARS);
    return { reference, text, norm: foldText(text) === "" ? "" : normalizeRef(text) };
  });
  const db = getDb();
  const stored = await readCatalogueRecord(db, botId);
  if (!stored || abortSignal?.aborted) return { items: asked.map(({ reference }) => ({ reference, found: false, suggestions: [], containing: [] })) };
  const visible = visibleColumns(stored.columns);
  const shown = wantedColumns === undefined ? visible : visible.filter((column) => wantedColumns.includes(column.label));
  const unknownColumns = wantedColumns?.filter((label) => !visible.some((column) => column.label === label)) ?? [];
  const norms = [...new Set(asked.map((entry) => entry.norm).filter((norm) => norm !== ""))];
  const rows =
    norms.length === 0
      ? []
      : await db
          .select({ ref: catRows.ref, refNorm: catRows.refNorm, data: catRows.data })
          .from(catRows)
          .where(sql`${eq(catRows.botId, botId)} and ${inArray(catRows.refNorm, norms)}`);
  const byNorm = new Map(rows.map((row) => [row.refNorm, row]));
  // The references not found, by their letters and digits: one statement suggests for all of them.
  const missing = [...new Set(asked.filter(({ norm }) => !byNorm.has(norm)).map(({ text }) => compactRef(text)).filter((compact) => compact.length >= MIN_FUZZY_CHARS))];
  const suggested = missing.length === 0 || abortSignal?.aborted ? new Map<string, Suggestion[]>() : await suggestionsFor(botId, stored.clientId, missing);
  const items: CatalogueItem[] = [];
  for (const { reference, text, norm } of asked) {
    const row = byNorm.get(norm);
    if (row) items.push({ reference, found: true, row: toAgentRow(row, shown) });
    else {
      const suggestions = suggested.get(compactRef(text)) ?? [];
      items.push({ reference, found: false, suggestions: suggestions.map(({ ref }) => ref), containing: suggestions.filter(({ contains }) => contains).map(({ ref }) => ref) });
    }
  }
  return unknownColumns.length > 0 ? { items, unknownColumns } : { items };
}

interface Suggestion {
  ref: string;
  /** Its letters and digits contain the ones asked for. */
  contains: boolean;
}

/**
 * Up to 3 references of the bot for each of `compacts`: the ones whose letters and digits contain it, then by trigram
 * similarity of them, in one statement under the search's statement timeout: a call may ask for 50 references, and
 * each lookup reads the trigram index of the whole table. A model asks this for a bare number («4321») as often as it
 * searches it, and the reference that contains it is then the answer, not merely a similar one. None when it fails
 * (recorded, CAT-D11): which references exist is already known by then, and that is what was asked.
 */
async function suggestionsFor(botId: string, clientId: string, compacts: readonly string[]): Promise<Map<string, Suggestion[]>> {
  const rows = await getDb()
    .transaction(async (tx) => {
      await tx.execute(sql`select set_config('pg_trgm.similarity_threshold', ${SIMILARITY}, true), set_config('statement_timeout', ${String(SEARCH_STATEMENT_TIMEOUT_MS)}, true)`);
      // A compact holds only letters and digits, so it needs no escaping inside a LIKE pattern.
      const contains = sql`strpos(${catRows.refCompact}, q.compact) > 0`;
      return tx.execute<{ compact: string; ref: string; contains: boolean }>(sql`
        select q.compact, s.ref, s.contains from unnest(${sql.raw("array[")}${sql.join(compacts.map((compact) => sql`${compact}`), sql`, `)}${sql.raw("]::text[]")}) as q(compact)
        cross join lateral (
          select ${catRows.ref} as ref, ${contains} as contains,
            row_number() over (order by ${contains} desc, similarity(${catRows.refCompact}, q.compact) desc, ${catRows.refNorm}) as n
          from ${catRows}
          where ${catRows.botId} = ${botId}::uuid and (${catRows.refCompact} % q.compact or ${catRows.refCompact} like '%' || q.compact || '%')
          order by n
          limit ${sql.raw(String(SUGGESTIONS))}) as s
        order by q.compact, s.n`);
    })
    .catch(async (error: unknown) => {
      await recordFailedRead("lookup", botId, clientId, error);
      return [];
    });
  const byCompact = new Map<string, Suggestion[]>();
  for (const { compact, ref, contains } of rows) byCompact.set(compact, [...(byCompact.get(compact) ?? []), { ref, contains }]);
  return byCompact;
}
