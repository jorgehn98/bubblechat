import { eq, sql } from "drizzle-orm";

import { agentConfig } from "@/cores/bots";
import { embed, MissingApiKeyError, ModelCallError } from "@/cores/models";
import { getDb, safeErrorCode, type Executor } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { record } from "@/platform/events";

import { knoSettings } from "../schema";
import type { KnowledgeHit } from "./contract";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "./limits";
import { guarded } from "./store";
import { normalizeSearchText } from "./text";

export const MAX_QUERY_CHARS = 300;
export const BRANCH_LIMIT = 30;
export const RESULT_LIMIT = 6;
/** Reciprocal rank fusion constant (KNO-D1). */
export const RRF_K = 60;
/**
 * Longest the query embedding may take before full-text search answers alone (KNO-D10). It has to stay well
 * under the agent's 10 s limit per tool call (AGT-D8), or a slow provider turns into a tool timeout.
 */
export const EMBED_DEADLINE_MS = 4_000;

interface HybridInput {
  botId: string;
  /** Normalized with normalizeSearchText, like the stored search_text. */
  text: string;
  /** Null when the query could not be embedded: the full-text branch alone answers. */
  vector: number[] | null;
}

type HitRow = {
  document_id: string;
  name: string;
  heading_path: string[];
  page: number | null;
  content: string;
  score: number | string;
};

/** Terms of the any-word query; a longer question keeps its first ones. */
const MAX_ANY_TERMS = 12;
/** Words every question has and no chunk is about, in the two languages of the product. They only add noise to an any-word match. */
const STOP_WORDS = new Set(
  `the and for are with that this from you your how can does what when where who was will not but has have there their which about into than then them they
  los las una uno unos unas del por para con que como cual cuales cuanto cuanta cuantos cuantas cuando donde quien quienes mas pero sus mis tus muy sin sobre entre hay son fue ser esta este estos estas eso esa ese`.split(/\s+/),
);

/**
 * The query as "a or b or c" for `websearch_to_tsquery`, from the words of the normalized text: any one of them
 * matches. Only letters and digits survive, so nothing the user typed can be a tsquery operator, and "or", the
 * one word that is, is under 3 characters. Words shorter than 3 characters (unless they hold a digit) and stop
 * words are dropped, the rest are deduplicated and cut to 12. Null when nothing is left: the caller keeps the
 * all-words query then.
 */
export function anyWordQuery(text: string): string | null {
  const words = (text.match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => (word.length >= 3 || /\p{N}/u.test(word)) && !STOP_WORDS.has(word));
  const terms = [...new Set(words)].slice(0, MAX_ANY_TERMS);
  return terms.length > 0 ? terms.join(" or ") : null;
}

const halfvecOf = (vector: number[]) => `[${vector.join(",")}]`;

/** The settings the hybrid query needs, applied with SET LOCAL: run them in the transaction that runs it. */
// The statement timeout bounds the text-only mode, whose any-word query can match many chunks of a large
// bot and ranks them all before keeping 30; a cancelled statement fails like any other search error.
export const HYBRID_SETTINGS = [
  "set local hnsw.iterative_scan = strict_order",
  "set local hnsw.ef_search = 100",
  "set local statement_timeout = 3000",
] as const;

/**
 * The SQL of the hybrid query: nearest chunks by cosine distance and best full-text matches, each limited
 * to 30 (pgvector 1.0 does not use an index without a LIMIT), fused by reciprocal rank and cut to 6. Both
 * branches see only the bot's chunks of the current embedding model. Exported so a test can EXPLAIN the
 * statement the app runs, not a copy of it.
 */
export function hybridQuery({ botId, text, vector }: HybridInput) {
  // Without a vector the text branch is all there is, and a natural question has no chunk with every one of its
  // words: any word matches then and the chunk with most of them ranks first. With one, the branch stays strict.
  const anyWord = vector ? null : anyWordQuery(text);
  const tsquery = sql`websearch_to_tsquery('simple', ${anyWord ?? text})`;
  const rank = anyWord ? sql`ts_rank(c.search_tsv, q.query)` : sql`ts_rank_cd(c.search_tsv, q.query)`;
  const vec = vector
    ? sql`
        select id, row_number() over (order by distance, id) as rnk from (
          select id, embedding <=> ${halfvecOf(vector)}::halfvec(${sql.raw(String(EMBEDDING_DIMENSIONS))}) as distance
          from kno_chunks
          where bot_id = ${botId} and embedding_model = ${EMBEDDING_MODEL}
          order by embedding <=> ${halfvecOf(vector)}::halfvec(${sql.raw(String(EMBEDDING_DIMENSIONS))}), id
          limit ${BRANCH_LIMIT}
        ) nearest`
    : sql`select null::bigint as id, null::bigint as rnk where false`;
  return sql`
    with vec as (${vec}),
    fts as (
      select id, row_number() over (order by rank desc, id) as rnk from (
        select c.id, ${rank} as rank
        from kno_chunks c, ${tsquery} as q(query)
        where c.bot_id = ${botId} and c.embedding_model = ${EMBEDDING_MODEL} and c.search_tsv @@ q.query
        order by rank desc, c.id
        limit ${BRANCH_LIMIT}
      ) matched
    ),
    fused as (
      select coalesce(vec.id, fts.id) as id,
        coalesce(1.0 / (${RRF_K} + vec.rnk), 0) + coalesce(1.0 / (${RRF_K} + fts.rnk), 0) as score
      from vec full join fts on vec.id = fts.id
    )
    select c.document_id, d.name, c.heading_path, c.page, c.content, fused.score
    from fused
    join kno_chunks c on c.id = fused.id
    join kno_documents d on d.id = c.document_id
    order by fused.score desc, c.id
    limit ${RESULT_LIMIT}`;
}

/** Runs the hybrid query. Run it inside a transaction: the SET LOCAL settings last until it ends. */
export async function hybridSearch(tx: Executor, input: HybridInput): Promise<KnowledgeHit[]> {
  for (const setting of HYBRID_SETTINGS) await tx.execute(sql.raw(setting));
  const rows = await tx.execute<HitRow>(hybridQuery(input));
  return [...rows].map((row) => ({
    documentId: row.document_id,
    documentName: row.name,
    section: row.heading_path,
    page: row.page,
    content: row.content,
    score: Number(row.score),
  }));
}

const errorCodeOf = (error: unknown): string =>
  error instanceof MissingApiKeyError || error instanceof ModelCallError ? error.code : safeErrorCode(error);

interface SearchOptions {
  conversationId?: string;
  /** The caller's own limit (the agent's tool call): when it fires, the embedding is abandoned like one past its deadline. */
  abortSignal?: AbortSignal;
  /** Replaces `EMBED_DEADLINE_MS`; tests shorten it. */
  embedDeadlineMs?: number;
}

/**
 * The chunks of a bot that answer a question: hybrid search, at most 6. The query embedding is attributed
 * to the conversation. If it cannot be made, or is not back within `EMBED_DEADLINE_MS` (or the caller gives
 * up first), full-text search answers alone and `knowledge.search_degraded` is recorded with the error code
 * only; the embedding request is aborted and its `mdl_calls` row closes as `aborted`.
 */
export async function search(botId: string, query: string, { conversationId, abortSignal, embedDeadlineMs = EMBED_DEADLINE_MS }: SearchOptions = {}): Promise<KnowledgeHit[]> {
  const trimmed = query.trim().slice(0, MAX_QUERY_CHARS).trim();
  const text = normalizeSearchText(trimmed);
  if (text === "" || !isUuid(botId)) return [];
  const config = await agentConfig(botId);
  if (!config) return [];
  // The admin's switch is the core's to honour, not something every caller must remember to ask first.
  // On by default: a bot with no row is on. Before the embedding, which costs money.
  const [setting] = await getDb().select({ enabled: knoSettings.agentEnabled }).from(knoSettings).where(eq(knoSettings.botId, botId));
  if (setting?.enabled === false) return [];

  let vector: number[] | null = null;
  try {
    const deadline = AbortSignal.timeout(embedDeadlineMs);
    const signal = abortSignal ? AbortSignal.any([abortSignal, deadline]) : deadline;
    // Raced as well as passed on, so the deadline holds even if the call is slow to notice it was aborted.
    const abandoned = new Promise<never>((_resolve, reject) => {
      const giveUp = () => reject(new ModelCallError(deadline.aborted ? "timeout" : "aborted"));
      if (signal.aborted) giveUp();
      else signal.addEventListener("abort", giveUp, { once: true });
    });
    const { embeddings } = await Promise.race([
      signal.aborted
        ? abandoned
        : embed({
            clientId: config.clientId,
            botId,
            ...(conversationId ? { conversationId } : {}),
            model: EMBEDDING_MODEL,
            dimensions: EMBEDDING_DIMENSIONS,
            values: [trimmed],
            privacy: { zdr: config.zdr },
            abortSignal: signal,
          }),
      abandoned,
    ]);
    vector = embeddings[0] ?? null;
  } catch (error) {
    await record({
      level: "warn",
      code: "knowledge.search_degraded",
      clientId: config.clientId,
      subjectType: "bot",
      subjectId: botId,
      data: { errorCode: errorCodeOf(error) },
    });
  }
  // Nobody will read what the text branch finds once the caller has given up.
  if (abortSignal?.aborted) return [];
  // A failure leaves as a code: the driver's error would carry the visitor's question.
  return guarded(() => getDb().transaction((tx) => hybridSearch(tx, { botId, text, vector })));
}
