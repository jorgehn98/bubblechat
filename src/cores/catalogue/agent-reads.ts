import { eq, sql, type SQL } from "drizzle-orm";

import { containsPattern, getDb, safeErrorCode } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { ownerOf } from "@/cores/bots";

import { HEAD_CHARS, MIN_FUZZY_CHARS, SEARCH_STATEMENT_TIMEOUT_MS, SIMILARITY, WORD_SIMILARITY, WORD_TYPO_SIMILARITY } from "./internal/limits";
import { guessLanguage, type CatalogueLanguage } from "./internal/language";
import { cleanText, compactRef, contentWords, foldText, normalizeRef, queryTerms, type QueryTerm } from "./internal/normalize";
import { countRows, readCatalogueRecord } from "./internal/store";
import type { CatalogueColumn } from "./internal/types";
import { catRows } from "./schema";

// Reads for `agent`, which runs a widget turn with no panel session: like `bots.agentConfig` (BOT-D8)
// they take a bot id and no Scope. The widget reaches them only with a bot the server already
// authorised, and the agent offers them only when `agentStatus` says the bot has a catalogue in use.

/** The most rows a search returns, and the most characters of a value. */
const MAX_RESULTS = 8;
// The longest a cell can be (CAT-D16): in practice a value is given whole.
const MAX_VALUE_CHARS = 5_000;
/** Candidates each tier of a search may bring; `total` counts them, so it is a lower bound above this. */
const CANDIDATES = 100;
const MAX_QUERY_CHARS = 200;
const MAX_WORDS = 8;
const SUGGESTIONS = 3;
/** Rows whose text the language of the catalogue is guessed from. */
const LANGUAGE_SAMPLE_ROWS = 10;

/** One row as the model sees it: only agent-visible columns, keyed by label, values cut to 5,000 characters. */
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
  columns: Array<{ key: string; label: string }>;
  language: CatalogueLanguage | null;
} | null> {
  if (!isUuid(botId)) return null;
  const db = getDb();
  const stored = await readCatalogueRecord(db, botId);
  if (!stored) return (await ownerOf(botId)) === null ? null : { enabled: true, rowCount: 0, columns: [], language: null };
  const columns = visibleColumns(stored.columns);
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
  /** More of the FROM clause after `cat_rows`: the word tier computes its matches once per row in laterals. */
  from?: SQL;
  where: SQL;
  score: SQL;
  /** Over the tier's own columns, aliased `c`: `c.score`, `c.ref_norm`, `c.ref_compact`, `c.id`. */
  order: SQL;
  /** Only the tiers after the reference ones: an exact reference is the answer, and the text tiers would only add noise. */
  afterReferences?: boolean;
}

/**
 * The candidates of a tier, as a CTE. `where` goes inside its own parentheses: `sql.join` adds none, so a tier
 * whose predicate has an `or` would otherwise escape the bot filter and the guard (it is what leaked a bot's
 * rows to another). A tier only runs when the tiers before it found fewer than `wanted` rows between them, and
 * the text tiers only when no reference equals the query: the guard is a one-time filter, so the scan of a later
 * tier is skipped, not just emptied.
 */
function candidatesOf(index: number, tier: Tier, botId: string, wanted: number, exactTiers: number): SQL {
  const before = Array.from({ length: index }, (_, previous) => sql`select id from ${sql.raw(`t${previous + 1}`)}`);
  const conditions = index === 0 ? [] : [sql`(select count(distinct id) from (${sql.join(before, sql` union all `)}) as seen) < ${sql.raw(String(wanted))}`];
  if (tier.afterReferences) {
    for (let exact = 0; exact < exactTiers; exact++) conditions.push(sql`not exists (select 1 from ${sql.raw(`t${exact + 1}`)})`);
  }
  const guard = conditions.length === 0 ? sql`true` : sql.join(conditions, sql` and `);
  return sql`${sql.raw(`t${index + 1}`)} as materialized (
    select c.* from (
      select ${catRows.id} as id, ${catRows.ref} as ref, ${catRows.refNorm} as ref_norm, ${catRows.refCompact} as ref_compact, ${catRows.data} as data,
        ${sql.raw(String(index + 1))}::int as tier, (${tier.score})::real as score
      from ${catRows} ${tier.from ?? sql``}
      where ${guard} and ${catRows.botId} = ${botId}::uuid and (${tier.where})
    ) as c
    order by ${tier.order}
    limit ${sql.raw(String(Math.max(CANDIDATES, wanted)))})`;
}

/** A row contains a query word, in either spelling of a quantity. */
function containsTerm({ joined, split }: QueryTerm): SQL {
  return joined === split
    ? sql`${catRows.searchText} like ${containsPattern(joined)}`
    : sql`(${catRows.searchText} like ${containsPattern(joined)} or ${catRows.searchText} like ${containsPattern(split)})`;
}

/** The start of a row's searched text, which the text tiers rank by and typos are compared with (see `HEAD_CHARS`). */
const head = sql`left(${catRows.searchText}, ${sql.raw(String(HEAD_CHARS))})`;

/**
 * The word-by-word tier (CAT-D9): a row is a candidate when it contains any word of the query, and scores the sum of
 * the weights of the words it contains. A word weighs ln((N + 1) / (df + 1)), N being the bot's rows and df the rows
 * that contain it, so a word almost every row has («led», «negro») barely counts and a rare one decides. A word that
 * no row contains is taken as a typo: it counts, weighted by its similarity, where it is close (word similarity ≥ 0.5)
 * to a word of the start of the row's text, and only on rows that contain another word of the query (on every row
 * when none of its words occurs). The statistics are a CTE that only runs when this tier does.
 */
function wordTier(terms: readonly QueryTerm[], botId: string): { stats: SQL; tier: Tier } {
  const ofBot = sql`${catRows.botId} = ${botId}::uuid`;
  const stats = sql`w as materialized (select
    (select count(*) from ${catRows} where ${ofBot})::float8 as n,
    ${sql.join(
      terms.map((term, i) => sql`(select count(*) from ${catRows} where ${ofBot} and ${containsTerm(term)})::float8 as ${sql.raw(`df${i}`)}`),
      sql`, `,
    )})`;
  const df = (i: number) => sql`(select ${sql.raw(`df${i}`)} from w)`;
  const known = sql.join(terms.map((_, i) => sql`(${df(i)} > 0)::int`), sql` + `);
  const anyMatch = sql.join(terms.map((_, i) => sql`m.${sql.raw(`m${i}`)}`), sql` or `);
  // OFFSET 0 keeps each lateral a subquery of its own: pulled up, its expressions would be evaluated again wherever they are used.
  const from = sql`
    cross join lateral (select ${sql.join(terms.map((term, i) => sql`${containsTerm(term)} as ${sql.raw(`m${i}`)}`), sql`, `)} offset 0) as m
    cross join lateral (select ${sql.join(
      terms.map(
        (term, i) =>
          sql`case when ${df(i)} = 0 and (${anyMatch} or (${known}) = 0) then word_similarity(${term.joined}, ${head}) else 0 end as ${sql.raw(`s${i}`)}`,
      ),
      sql`, `,
    )} offset 0) as u`;
  const score = sql.join(
    terms.map(
      (_, i) =>
        sql`ln(((select n from w) + 1) / (${df(i)} + 1)) * (case when m.${sql.raw(`m${i}`)} then 1 when u.${sql.raw(`s${i}`)} >= ${sql.raw(WORD_TYPO_SIMILARITY)} then u.${sql.raw(`s${i}`)} else 0 end)`,
    ),
    sql` + `,
  );
  return { stats, tier: { from, where: sql`(${score}) > 0`, score, order: sql`c.score desc, c.ref_norm`, afterReferences: true } };
}

/**
 * Tiered search in one query: the tiers are in order, a row counts once at its best tier, and every tier is capped.
 * 1 reference equals the query, 2 its letters and digits equal, 3 the reference starts with them, 4 it contains them,
 * 5 the searchable text contains every word of the query, 6 it contains some of them, weighted by how rare each is in
 * the bot's catalogue and forgiving a typo per word, 7 the searchable text is trigram-close to the whole query (word
 * similarity ≥ 0.4). The words are the query's content words: stop words and punctuation at the edges are dropped.
 * A tier only runs while the ones before it have found fewer rows than asked for, and tiers 4 to 7 only when no
 * reference equals the query, so an exact reference never pays for the text tiers. A query under 3 characters only
 * uses tiers 1 to 3. At most `limit` rows (8 at most), how many candidates the tiers that ran brought (a lower bound)
 * and, when nothing matched, the words of the query that no row contains, for the model to change those.
 */
export async function search(
  botId: string,
  query: string,
  options: {
    limit?: number;
    /** Replaces `SEARCH_STATEMENT_TIMEOUT_MS`; tests shorten it. */
    statementTimeoutMs?: number;
    /** The caller's own limit (the agent's tool call): once it fires nothing is read, and the answer is empty. */
    abortSignal?: AbortSignal;
  } = {},
): Promise<{ total: number; rows: AgentCatalogueRow[]; missingWords?: string[] }> {
  const none = { total: 0, rows: [] };
  if (!isUuid(botId) || options.abortSignal?.aborted) return none;
  const text = cleanText(query).slice(0, MAX_QUERY_CHARS);
  const norm = normalizeRef(text);
  const compact = compactRef(text);
  const folded = foldText(text);
  // A query that is only combining marks folds to nothing: there is nothing to look for.
  if (norm === "" || folded === "") return none;
  const requested = Math.trunc(options.limit ?? MAX_RESULTS);
  const limit = Number.isFinite(requested) ? Math.min(MAX_RESULTS, Math.max(1, requested)) : MAX_RESULTS;

  const byLength = sql`char_length(c.ref_compact), c.ref_norm`;
  const tiers: Tier[] = [{ where: sql`${catRows.refNorm} = ${norm}`, score: sql`0`, order: sql`c.id` }];
  if (compact !== "") {
    tiers.push({ where: sql`${catRows.refCompact} = ${compact}`, score: sql`0`, order: sql`c.ref_norm` });
    tiers.push({ where: sql`${catRows.refCompact} like ${`${compact}%`}`, score: sql`0`, order: byLength });
  }
  const exactTiers = compact === "" ? 1 : 2;
  const fuzzy = norm.length >= MIN_FUZZY_CHARS;
  if (fuzzy && compact.length >= MIN_FUZZY_CHARS) {
    tiers.push({ where: sql`${catRows.refCompact} like ${containsPattern(compact)}`, score: sql`0`, order: byLength, afterReferences: true });
  }
  const allTerms = queryTerms(contentWords(folded));
  // Only the LIKEs are capped: each is an extra condition to scan with, while the similarity compares the whole query once.
  const terms = allTerms.slice(0, MAX_WORDS);
  let stats: SQL | null = null;
  if (fuzzy && terms.length > 0) {
    // A quantity is stored as "15w" or as "15 w": both spellings of the whole query are tried and the better one scores.
    const spellings = [...new Set([allTerms.map((term) => term.joined).join(" "), allTerms.map((term) => term.split).join(" ")])];
    const closeTo = sql`(${sql.join(spellings.map((spelling) => sql`${spelling} <% ${catRows.searchText}`), sql` or `)})`;
    const headScore = sql`greatest(${sql.join(spellings.map((spelling) => sql`word_similarity(${spelling}, ${head})`), sql`, `)})`;
    const wholeScore = sql`greatest(${sql.join(spellings.map((spelling) => sql`word_similarity(${spelling}, ${catRows.searchText})`), sql`, `)})`;
    // Every word first, then some of them by how rare they are, then the whole query merely close: a row with every
    // word is a better answer than one with a few, and both than one that only looks like the query.
    tiers.push({ where: sql.join(terms.map(containsTerm), sql` and `), score: headScore, order: sql`c.score desc, c.ref_norm`, afterReferences: true });
    const words = wordTier(terms, botId);
    stats = words.stats;
    tiers.push(words.tier);
    tiers.push({ where: closeTo, score: wholeScore, order: sql`c.score desc, c.ref_norm`, afterReferences: true });
  }

  const db = getDb();
  const stored = await readCatalogueRecord(db, botId);
  // Nobody will read the answer once the caller has given up, so the query does not start. One already running is
  // bounded by its statement timeout: the driver's `cancel()` is not reachable through drizzle.
  if (!stored || options.abortSignal?.aborted) return none;
  const timeoutMs = String(options.statementTimeoutMs ?? SEARCH_STATEMENT_TIMEOUT_MS);
  const { rows, missingWords } = await db
    .transaction(async (tx) => {
      // Local to this transaction, so the pooled connection does not keep them.
      await tx.execute(sql`select set_config('pg_trgm.word_similarity_threshold', ${WORD_SIMILARITY}, true), set_config('statement_timeout', ${timeoutMs}, true)`);
      const found = sql.join(tiers.map((_, index) => sql`select * from ${sql.raw(`t${index + 1}`)}`), sql` union all `);
      const ctes = [...(stats ? [stats] : []), ...tiers.map((tier, index) => candidatesOf(index, tier, botId, limit, exactTiers))];
      const rows = await tx.execute<{ ref: string; data: unknown; total: string | number }>(sql`
        with ${sql.join(ctes, sql`, `)}
        select ref, data, count(*) over () as total from (
          select distinct on (id) id, ref, ref_norm, data, tier, score
          from (${found}) as found
          order by id, tier, score desc
        ) as best
        order by tier, score desc, ref_norm
        limit ${sql.raw(String(limit))}`);
      if (rows.length > 0 || terms.length === 0) return { rows, missingWords: undefined };
      // Nothing matched: the words no row contains are the ones to change (a typo the word tier did not forgive, a word of another language).
      const missing = await tx.execute<{ word: string }>(sql`
        select word from (values ${sql.join(
          terms.map((term, i) => sql`(${i}, ${term.joined}, not exists (select 1 from ${catRows} where ${catRows.botId} = ${botId}::uuid and ${containsTerm(term)}))`),
          sql`, `,
        )}) as q(i, word, missing)
        where missing order by i`);
      return { rows, missingWords: missing.map((entry) => entry.word) };
    })
    .catch((error: unknown) => {
      // The driver's error carries the query and its parameters, which are the visitor's words: only the code leaves (57014 is a cancelled query).
      // oxlint-disable-next-line eslint/preserve-caught-error
      throw new Error(`Catalogue search failed: ${safeErrorCode(error)}`);
    });
  const visible = visibleColumns(stored.columns);
  const result = { total: Number(rows[0]?.total ?? 0), rows: rows.map((row) => toAgentRow(row, visible)) };
  return missingWords && missingWords.length > 0 ? { ...result, missingWords } : result;
}
/** Exact normalised reference; otherwise up to 3 suggested references by trigram similarity on ref_compact. */
export async function getByRef(
  botId: string,
  reference: string,
  { abortSignal }: { /** Like `search`'s: once it fires nothing more is read, and the answer is "not found". */ abortSignal?: AbortSignal } = {},
): Promise<{ found: true; row: AgentCatalogueRow } | { found: false; suggestions: string[] }> {
  const missing = { found: false as const, suggestions: [] as string[] };
  if (!isUuid(botId) || abortSignal?.aborted) return missing;
  const text = cleanText(reference).slice(0, MAX_QUERY_CHARS);
  const norm = normalizeRef(text);
  if (norm === "" || foldText(text) === "") return missing;
  const db = getDb();
  const stored = await readCatalogueRecord(db, botId);
  if (!stored || abortSignal?.aborted) return missing;
  const [row] = await db
    .select({ ref: catRows.ref, data: catRows.data })
    .from(catRows)
    .where(sql`${eq(catRows.botId, botId)} and ${catRows.refNorm} = ${norm}`);
  if (row) return { found: true, row: toAgentRow(row, visibleColumns(stored.columns)) };

  const compact = compactRef(text);
  if (compact.length < MIN_FUZZY_CHARS || abortSignal?.aborted) return missing;
  const similar = await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('pg_trgm.similarity_threshold', ${SIMILARITY}, true)`);
    return tx.execute<{ ref: string }>(sql`
      select ${catRows.ref} as ref from ${catRows}
      where ${catRows.botId} = ${botId}::uuid and ${catRows.refCompact} % ${compact}
      order by similarity(${catRows.refCompact}, ${compact}) desc, ${catRows.refNorm}
      limit ${sql.raw(String(SUGGESTIONS))}`);
  });
  return { found: false, suggestions: similar.map((entry) => entry.ref) };
}
