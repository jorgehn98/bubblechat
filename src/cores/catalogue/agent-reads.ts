import { eq, sql, type SQL } from "drizzle-orm";

import { containsPattern, getDb, safeErrorCode } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { ownerOf } from "@/cores/bots";

import { MIN_FUZZY_CHARS, SEARCH_STATEMENT_TIMEOUT_MS, SIMILARITY, WORD_SIMILARITY } from "./internal/limits";
import { guessLanguage, type CatalogueLanguage } from "./internal/language";
import { cleanText, compactRef, foldText, normalizeRef, queryTerms } from "./internal/normalize";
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
  where: SQL;
  score: SQL;
  order: SQL;
}

/**
 * The candidates of a tier, as a CTE. `where` goes inside its own parentheses: `sql.join` adds none, so a tier
 * whose predicate has an `or` would otherwise escape the bot filter and the guard (it is what leaked a bot's
 * rows to another). A tier only runs when the tiers before it found fewer than `limit`
 * rows between them: the guard is a one-time filter, so the scan of a later tier is skipped, not just emptied.
 */
function candidatesOf(index: number, { where, score, order }: Tier, botId: string, limit: number): SQL {
  const before = Array.from({ length: index }, (_, previous) => sql`select id from ${sql.raw(`t${previous + 1}`)}`);
  const guard = index === 0 ? sql`true` : sql`(select count(distinct id) from (${sql.join(before, sql` union all `)}) as seen) < ${sql.raw(String(limit))}`;
  return sql`${sql.raw(`t${index + 1}`)} as materialized (
    select ${catRows.id} as id, ${catRows.ref} as ref, ${catRows.refNorm} as ref_norm, ${catRows.data} as data,
      ${sql.raw(String(index + 1))}::int as tier, (${score})::real as score
    from ${catRows}
    where ${guard} and ${catRows.botId} = ${botId}::uuid and (${where})
    order by ${order}
    limit ${sql.raw(String(CANDIDATES))})`;
}

/**
 * Tiered search (stage-02 §8) in one query: the tiers are in order, a row counts once at its best tier, and
 * every tier is capped. 1 reference equals the query, 2 its letters and digits equal, 3 the reference starts
 * with them, 4 it contains them, 5 the searchable text contains every word, 6 the searchable text is
 * trigram-close to the query (word similarity ≥ 0.4, which forgives a typo or two). A row with every word is a
 * better answer than a fuzzy one, so 5 comes before 6; both rank by that similarity. A tier only runs while the ones
 * before it have found fewer than `limit` rows, so an exact reference never pays for the fuzzy tiers. A query
 * under 3 characters only uses tiers 1 to 3. At most `limit` rows (8 at most) and how many candidates the
 * tiers that ran brought (a lower bound).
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
): Promise<{ total: number; rows: AgentCatalogueRow[] }> {
  const none = { total: 0, rows: [] };
  if (!isUuid(botId) || options.abortSignal?.aborted) return none;
  const text = cleanText(query).slice(0, MAX_QUERY_CHARS);
  const norm = normalizeRef(text);
  const compact = compactRef(text);
  const folded = foldText(text);
  // A query that is only combining marks folds to nothing: there is nothing to look for.
  if (norm === "" || folded === "") return none;
  const wanted = Math.trunc(options.limit ?? MAX_RESULTS);
  const limit = Number.isFinite(wanted) ? Math.min(MAX_RESULTS, Math.max(1, wanted)) : MAX_RESULTS;

  const byLength = sql`char_length(${catRows.refCompact}), ${catRows.refNorm}`;
  const tiers: Tier[] = [{ where: sql`${catRows.refNorm} = ${norm}`, score: sql`0`, order: sql`${catRows.id}` }];
  if (compact !== "") {
    tiers.push({ where: sql`${catRows.refCompact} = ${compact}`, score: sql`0`, order: sql`${catRows.refNorm}` });
    tiers.push({ where: sql`${catRows.refCompact} like ${`${compact}%`}`, score: sql`0`, order: byLength });
  }
  const fuzzy = norm.length >= MIN_FUZZY_CHARS;
  if (fuzzy && compact.length >= MIN_FUZZY_CHARS) {
    tiers.push({ where: sql`${catRows.refCompact} like ${containsPattern(compact)}`, score: sql`0`, order: byLength });
  }
  if (fuzzy) {
    // A quantity is stored as "15w" or as "15 w": both spellings of the whole query are tried and the better one scores.
    const terms = queryTerms(folded);
    const spellings = [...new Set([terms.map((term) => term.joined).join(" "), terms.map((term) => term.split).join(" ")])];
    const closeTo = sql`(${sql.join(spellings.map((spelling) => sql`${spelling} <% ${catRows.searchText}`), sql` or `)})`;
    const score = sql`greatest(${sql.join(spellings.map((spelling) => sql`word_similarity(${spelling}, ${catRows.searchText})`), sql`, `)})`;
    // Only the LIKEs are capped: each is an extra condition to scan with, while the similarity compares the whole query once.
    const contains = sql.join(
      terms.slice(0, MAX_WORDS).map(({ joined, split }) =>
        joined === split
          ? sql`${catRows.searchText} like ${containsPattern(joined)}`
          : sql`(${catRows.searchText} like ${containsPattern(joined)} or ${catRows.searchText} like ${containsPattern(split)})`,
      ),
      sql` and `,
    );
    // A row with every word is a better answer than one that is merely close, so it comes first; the fuzzy tier
    // then fills what is left, and a query with a typo (no row has every word) is answered by it alone.
    tiers.push({ where: contains, score, order: sql`${score} desc, ${catRows.refNorm}` });
    tiers.push({ where: closeTo, score, order: sql`${score} desc, ${catRows.refNorm}` });
  }

  const db = getDb();
  const stored = await readCatalogueRecord(db, botId);
  // Nobody will read the answer once the caller has given up, so the query does not start. One already running is
  // bounded by its statement timeout: the driver's `cancel()` is not reachable through drizzle.
  if (!stored || options.abortSignal?.aborted) return none;
  const timeoutMs = String(options.statementTimeoutMs ?? SEARCH_STATEMENT_TIMEOUT_MS);
  const rows = await db
    .transaction(async (tx) => {
      // Local to this transaction, so the pooled connection does not keep them.
      await tx.execute(sql`select set_config('pg_trgm.word_similarity_threshold', ${WORD_SIMILARITY}, true), set_config('statement_timeout', ${timeoutMs}, true)`);
      const found = sql.join(tiers.map((_, index) => sql`select * from ${sql.raw(`t${index + 1}`)}`), sql` union all `);
      return tx.execute<{ ref: string; data: unknown; total: string | number }>(sql`
        with ${sql.join(tiers.map((tier, index) => candidatesOf(index, tier, botId, limit)), sql`, `)}
        select ref, data, count(*) over () as total from (
          select distinct on (id) id, ref, ref_norm, data, tier, score
          from (${found}) as found
          order by id, tier, score desc
        ) as best
        order by tier, score desc, ref_norm
        limit ${sql.raw(String(limit))}`);
    })
    .catch((error: unknown) => {
      // The driver's error carries the query and its parameters, which are the visitor's words: only the code leaves (57014 is a cancelled query).
      // oxlint-disable-next-line eslint/preserve-caught-error
      throw new Error(`Catalogue search failed: ${safeErrorCode(error)}`);
    });
  const visible = visibleColumns(stored.columns);
  return { total: Number(rows[0]?.total ?? 0), rows: rows.map((row) => toAgentRow(row, visible)) };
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
