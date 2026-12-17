import { randomUUID } from "node:crypto";

import { z } from "zod";

import { getDb, safeErrorCode, type Db } from "@/platform/db";
import { parseRecord } from "@/platform/events/codes";

import { mdlCalls } from "../schema";
import { boundedCost, boundedCount, boundedName, monotonicClock, safeRecord, timingSince, upsertCalls, type CallRow } from "./calls";
import { isRecord, MissingApiKeyError, ModelCallError } from "./errors";
import { rerankInputSchema, type RerankInput } from "./input";
import { providerPreferences } from "./routing";
import { transportFor, type Transport } from "./transport";

export interface RerankResult {
  /** The id of the call in mdl_calls. */
  turnId: string;
  /** At most `topN` documents, most relevant first: their position in the input and the model's score. */
  ranking: { index: number; score: number }[];
}

interface Deps {
  db: Db;
  /** Which key and endpoint to use; by default the client's own (`transportFor`). Tests pass a fake. */
  transport?: Transport;
  /** Longest a rerank request may take; tests shorten it. */
  timeoutMs?: number;
  /** Monotonic clock for the duration; tests pass a fake. */
  now?: () => number;
}

/**
 * A rerank sits between the search and the answer, and its caller falls back to its own order when it fails
 * (KNO-D14): waiting longer than this is worse than the fallback. Vendors publish median latencies under a second
 * except Qwen3 Reranker 8B (about 5 s).
 */
const RERANK_TIMEOUT_MS = 15_000;

// The response as OpenRouter's OpenAPI describes it; extra fields are tolerated and `document` (the echo) is not read.
const responseSchema = z.object({
  results: z.array(z.object({ index: z.int().nonnegative(), relevance_score: z.number() })).min(1),
});

/**
 * Orders documents by relevance to a query with OpenRouter's `POST /rerank` (MDL-D28), in one request recorded as one
 * mdl_calls row (purpose `rerank`): written before the call and closed in a single write after it, like `embed`
 * (MDL-D2, MDL-D10). The AI SDK provider has no reranking model, so the request is a plain fetch with the transport's
 * key and base URL, no redirects and a deadline.
 */
export function rerank(input: RerankInput, db?: Db): Promise<RerankResult> {
  return startRerank(input, { db: db ?? getDb() });
}

export async function startRerank(rawInput: RerankInput, { db, transport: given, timeoutMs = RERANK_TIMEOUT_MS, now = monotonicClock }: Deps): Promise<RerankResult> {
  const input = parseRecord(rerankInputSchema, rawInput, "rerank input");
  const { clientId, botId } = input;
  const transport = given ?? (await transportFor(clientId, db));
  const { apiKey } = transport;
  if (!apiKey) throw new MissingApiKeyError();

  const turnId = randomUUID();
  const call = {
    turnId,
    step: 0,
    clientId,
    botId,
    conversationId: input.conversationId ?? null,
    purpose: "rerank",
    keyMode: transport.keyMode,
    modelRequested: input.model,
  } satisfies Partial<CallRow>;
  // No model call without a record (MDL-D2): if this write fails, nothing is called.
  await db.insert(mdlCalls).values({ ...call, outcome: "started", costState: "pending" });

  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = input.abortSignal ? AbortSignal.any([input.abortSignal, timeout]) : timeout;
  let row: CallRow;
  let ranking: RerankResult["ranking"] | undefined;
  const startedAt = now();
  try {
    const response = await fetch(`${transport.baseURL}/rerank`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        model: input.model,
        query: input.query,
        documents: input.documents,
        top_n: input.topN,
        provider: providerPreferences(input.privacy, input.provider),
        // Groups the rerank with its conversation's requests in OpenRouter's logs, as `generateObject` does (MDL-D26).
        ...(input.conversationId === undefined ? {} : { session_id: input.conversationId }),
      }),
      // The key is in the header: a redirect would carry it elsewhere.
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      // The body may repeat the query or the documents (MDL-D6): it is never read.
      await response.body?.cancel().catch(() => undefined);
      throw new ModelCallError(`http_${response.status}`);
    }
    const body: unknown = await response.json().catch(() => undefined);
    // The deadline or the caller can stop the body half-way: that is a timeout or an abort, not an invalid answer.
    if (signal.aborted) throw signal.reason;
    const usage = isRecord(body) && isRecord(body.usage) ? body.usage : undefined;
    const costUsd = boundedCost(usage?.cost);
    ranking = rankingOf(body, input.documents.length, input.topN);
    row = {
      ...call,
      outcome: ranking ? "completed" : "failed",
      modelUsed: isRecord(body) ? boundedName(body.model) : null,
      providerName: isRecord(body) ? boundedName(body.provider) : null,
      // Rerank models count tokens or search units; the tokens, when reported, go where an embedding's go.
      inputTokens: boundedCount(usage?.total_tokens),
      outputTokens: 0,
      costUsd,
      // Like an embedding there is no generation to look up later (MDL-D28): without a cost now there is none.
      costState: costUsd !== null ? "known" : "unavailable",
      errorCode: ranking ? null : "invalid_response",
      settledAt: new Date(),
      ...timingSince(startedAt, now()),
    };
  } catch (error) {
    const aborted = input.abortSignal?.aborted === true;
    const errorCode = aborted ? "aborted" : timeout.aborted ? "timeout" : error instanceof ModelCallError ? error.code : "network";
    row = { ...call, outcome: aborted ? "aborted" : "failed", costState: "unavailable", errorCode: aborted ? null : errorCode, settledAt: new Date(), ...timingSince(startedAt, now()) };
  }

  const event = { clientId, subjectType: "model_call", subjectId: turnId } as const;
  try {
    await upsertCalls(db, [row]);
  } catch (error) {
    // The ranking was paid for and is returned anyway; only this call's cost record is lost, as with `embed`.
    await safeRecord({ level: "error", code: "models.record_failed", ...event, data: { botId, errorCode: safeErrorCode(error) } }, db);
    if (!ranking) throw new ModelCallError(row.errorCode ?? "aborted");
    return { turnId, ranking };
  }
  if (row.outcome === "failed") {
    await safeRecord({ level: "error", code: "models.call_failed", ...event, data: { botId, step: 0, errorCode: row.errorCode ?? null } }, db);
  } else if (row.outcome === "completed" && row.costState === "unavailable") {
    await safeRecord({ level: "warn", code: "models.cost_unavailable", ...event, data: { botId, step: 0 } }, db);
  }
  if (!ranking) throw new ModelCallError(row.errorCode ?? "aborted");
  return { turnId, ranking };
}

/**
 * The results most relevant first, cut to `topN`. A response that names a document twice or one that was not sent
 * cannot be trusted: null.
 */
function rankingOf(body: unknown, documents: number, topN: number): RerankResult["ranking"] | undefined {
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) return undefined;
  const seen = new Set<number>();
  for (const { index } of parsed.data.results) {
    if (index >= documents || seen.has(index)) return undefined;
    seen.add(index);
  }
  return parsed.data.results
    .map(({ index, relevance_score: score }) => ({ index, score }))
    .toSorted((a, b) => b.score - a.score)
    .slice(0, topN);
}
