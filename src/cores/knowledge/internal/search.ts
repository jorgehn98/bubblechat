import { sql } from "drizzle-orm";

import { agentConfig } from "@/cores/bots";
import { embed, MissingApiKeyError, ModelCallError, rerank } from "@/cores/models";
import { getDb, safeErrorCode, type Executor } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { record } from "@/platform/events";

import { embeddingInput } from "./chunk";
import type { KnowledgeHit } from "./contract";
import { EMBEDDING_DIMENSIONS } from "./limits";
import { searchSettings, type SearchSettings } from "./search-settings";
import { guarded, hasChunks } from "./store";
import { normalizeSearchText } from "./text";

export const MAX_QUERY_CHARS = 300;
export const BRANCH_LIMIT = 30;
export const RESULT_LIMIT = 6;
/** Fused candidates a reranker orders when the bot has one (KNO-D14); the best `RESULT_LIMIT` of its order are kept. */
export const RERANK_CANDIDATES = 30;

/**
 * The one-sentence task Qwen3 embedding models expect before a query (and never before a document): their model card
 * reports 1 to 5 % better retrieval with it and recommends writing it in English, whatever the language of the query.
 */
const QWEN3_QUERY_TASK = "Given a question a customer asks a business, retrieve passages of the business's knowledge base that answer it";

/**
 * What is embedded for a query. A Qwen3 embedding model gets the instruction in the format of its model card,
 * `Instruct: {task}\nQuery:{query}` (KNO-D6); any other model, the query as it is. Documents are never prefixed, so
 * this needs no reindex.
 */
export function queryForEmbedding(model: string, query: string): string {
  return model.startsWith("qwen/qwen3-embedding-") ? `Instruct: ${QWEN3_QUERY_TASK}\nQuery:${query}` : query;
}
/** Reciprocal rank fusion constant (KNO-D1). */
export const RRF_K = 60;

interface HybridInput {
  botId: string;
  /** Normalized with normalizeSearchText, like the stored search_text. */
  text: string;
  /** Null when the query could not be embedded: the full-text branch alone answers. */
  vector: number[] | null;
  /** The bot's embedding model: the vector branch reads only its chunks, whose vectors share the query's space. */
  model: string;
  /** How many fused chunks to return: `RESULT_LIMIT`, or `RERANK_CANDIDATES` for a reranker to order. */
  limit?: number;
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
 * to 30 (pgvector 1.0 does not use an index without a LIMIT), fused by reciprocal rank and cut to 6 (or `limit`).
 * The vector branch sees only the bot's chunks of its embedding model; the text branch sees all the bot's chunks,
 * whatever model made their vectors, so keywords keep answering while a reindex runs (KNO-D12). Exported so a test can
 * EXPLAIN the statement the app runs, not a copy of it.
 */
export function hybridQuery({ botId, text, vector, model, limit = RESULT_LIMIT }: HybridInput) {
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
          where bot_id = ${botId} and embedding_model = ${model}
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
        where c.bot_id = ${botId} and c.search_tsv @@ q.query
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
    limit ${limit}`;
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
  /** The caller giving up (the agent's tool call, the visitor leaving): the embedding is abandoned. */
  abortSignal?: AbortSignal;
}

/**
 * The chunks of a bot that answer a question: hybrid search, at most 6. The query embedding is attributed
 * to the conversation. The embedding is waited for as long as the model layer waits (`models.embed`); if it
 * cannot be made, full-text search answers alone and `knowledge.search_degraded` is recorded with the error code
 * only. If the caller gives up first, the embedding request is aborted and its `mdl_calls` row closes as `aborted`.
 */
export async function search(botId: string, query: string, { conversationId, abortSignal }: SearchOptions = {}): Promise<KnowledgeHit[]> {
  const trimmed = query.trim().slice(0, MAX_QUERY_CHARS).trim();
  const text = normalizeSearchText(trimmed);
  if (text === "" || !isUuid(botId)) return [];
  const config = await agentConfig(botId);
  if (!config) return [];
  // The admin's switch is the core's to honour, not something every caller must remember to ask first.
  // On by default: a bot with no row is on. Before the embedding, which costs money.
  const settings = await searchSettings(botId);
  if (!settings.agentEnabled) return [];
  const { embedding } = settings;

  let vector: number[] | null = null;
  // Without a chunk of the bot's model (a reindex to a new one is running, KNO-D12) the vector branch can find nothing:
  // the question is not embedded, which saves the call, and the text branch answers alone, matching any of its words
  // as when the embedding fails, since a natural question seldom has a chunk with every one of them.
  if (await hasChunks(getDb(), botId, embedding.model)) {
    try {
      // Raced as well as passed on, so a caller that gives up does not wait for a call that is slow to notice it was aborted.
      const abandoned = new Promise<never>((_resolve, reject) => {
        const giveUp = () => reject(new ModelCallError("aborted"));
        if (abortSignal?.aborted) giveUp();
        else abortSignal?.addEventListener("abort", giveUp, { once: true });
      });
      const { embeddings } = await Promise.race([
        abortSignal?.aborted
          ? abandoned
          : embed({
              clientId: config.clientId,
              botId,
              ...(conversationId ? { conversationId } : {}),
              model: embedding.model,
              dimensions: EMBEDDING_DIMENSIONS,
              values: [queryForEmbedding(embedding.model, trimmed)],
              ...(embedding.provider ? { provider: embedding.provider } : {}),
              privacy: { zdr: config.zdr },
              ...(abortSignal ? { abortSignal } : {}),
            }),
        abandoned,
      ]);
      vector = embeddings[0] ?? null;
    } catch (error) {
      await recordDegraded("knowledge.search_degraded", config.clientId, botId, error);
    }
  }
  // Nobody will read what the text branch finds once the caller has given up.
  if (abortSignal?.aborted) return [];
  const limit = settings.rerank ? RERANK_CANDIDATES : RESULT_LIMIT;
  // A failure leaves as a code: the driver's error would carry the visitor's question.
  const hits = await guarded(() => getDb().transaction((tx) => hybridSearch(tx, { botId, text, vector, model: embedding.model, limit })));
  if (!settings.rerank) return hits;
  return reranked(hits, { botId, clientId: config.clientId, zdr: config.zdr, query: trimmed, reranker: settings.rerank, conversationId, abortSignal });
}

/**
 * Records that the search answered with less than it could. `record` never throws for a failed write (it logs the code
 * and returns false), so the answer survives an event that cannot be written.
 */
const recordDegraded = (code: "knowledge.search_degraded" | "knowledge.rerank_degraded", clientId: string, botId: string, error: unknown) =>
  record({ level: "warn", code, clientId, subjectType: "bot", subjectId: botId, data: { errorCode: errorCodeOf(error) } });

interface RerankContext {
  botId: string;
  clientId: string;
  zdr: boolean;
  query: string;
  reranker: NonNullable<SearchSettings["rerank"]>;
  conversationId?: string;
  abortSignal?: AbortSignal;
}

/**
 * The best `RESULT_LIMIT` of the fused candidates in the reranker's order, with its score (KNO-D14). Up to
 * `RESULT_LIMIT` candidates are all returned anyway, so they are not sent. A reranker that returns fewer than asked
 * keeps its order for those, and the rest of the candidates fill the places left in the search's order, with their own
 * score: a search with a reranker never returns fewer chunks than one without. If the rerank fails or times out, the
 * search's own order answers and `knowledge.rerank_degraded` is recorded with the error code only.
 */
async function reranked(hits: KnowledgeHit[], { botId, clientId, zdr, query, reranker, conversationId, abortSignal }: RerankContext): Promise<KnowledgeHit[]> {
  if (hits.length <= RESULT_LIMIT) return hits;
  try {
    const { ranking } = await rerank({
      clientId,
      botId,
      ...(conversationId ? { conversationId } : {}),
      model: reranker.model,
      query,
      // What the reranker reads of a chunk is what was embedded of it (KNO-D7): its document, its section and its text.
      documents: hits.map((hit) => embeddingInput(hit.documentName, { headingPath: hit.section, content: hit.content })),
      topN: RESULT_LIMIT,
      ...(reranker.provider ? { provider: reranker.provider } : {}),
      privacy: { zdr },
      ...(abortSignal ? { abortSignal } : {}),
    });
    const chosen = ranking.flatMap(({ index, score }) => {
      const hit = hits[index];
      return hit ? [{ ...hit, score }] : [];
    });
    const taken = new Set(ranking.map(({ index }) => index));
    const rest = hits.filter((_hit, index) => !taken.has(index));
    return [...chosen, ...rest].slice(0, RESULT_LIMIT);
  } catch (error) {
    if (abortSignal?.aborted) return [];
    await recordDegraded("knowledge.rerank_degraded", clientId, botId, error);
    return hits.slice(0, RESULT_LIMIT);
  }
}
