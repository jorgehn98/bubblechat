import { randomUUID } from "node:crypto";

import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { embedMany } from "ai";

import { getDb, safeErrorCode, type Db } from "@/platform/db";
import { parseRecord } from "@/platform/events/codes";

import { mdlCalls } from "../schema";
import { boundedCost, boundedCount, boundedName, monotonicClock, safeRecord, timingSince, upsertCalls, type CallRow } from "./calls";
import { isRecord, MissingApiKeyError, ModelCallError, modelErrorCode } from "./errors";
import { embedInputSchema, type EmbedInput } from "./input";
import { providerPreferences } from "./routing";
import { transportFor, type Transport } from "./transport";

export interface EmbedResult {
  /** The id of the call in mdl_calls. */
  turnId: string;
  /** One vector per value, in the order of the values, each with exactly the requested dimensions. */
  embeddings: number[][];
  /**
   * The input tokens and the cost in USD credits the response reported (null when it did not), as recorded in mdl_calls.
   * Only for an admin's estimate (the reindex of a bot, KNO-D6): a client scope never gets a cost (MDL-D8).
   */
  usage: { tokens: number | null; costUsd: string | null };
}

interface Deps {
  db: Db;
  /** Which key and endpoint to use; by default the client's own (`transportFor`). Tests pass a fake. */
  transport?: Transport;
  /** Longest an embedding request may take; tests shorten it. */
  timeoutMs?: number;
  /** Monotonic clock for the duration; tests pass a fake. */
  now?: () => number;
}

const EMBED_TIMEOUT_MS = 60_000;

/**
 * Embeds up to 128 values in one OpenRouter request and records it as one
 * mdl_calls row (purpose `embedding`). The row is written before the call and
 * closed in a single write after it (MDL-D2, MDL-D10); the caller batches.
 */
export function embed(input: EmbedInput, db?: Db): Promise<EmbedResult> {
  return startEmbed(input, { db: db ?? getDb() });
}

export async function startEmbed(rawInput: EmbedInput, { db, transport: given, timeoutMs = EMBED_TIMEOUT_MS, now = monotonicClock }: Deps): Promise<EmbedResult> {
  const input = parseRecord(embedInputSchema, rawInput, "embed input");
  const { clientId, botId, dimensions } = input;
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
    purpose: "embedding",
    keyMode: transport.keyMode,
    modelRequested: input.model,
  } satisfies Partial<CallRow>;
  // No model call without a record (MDL-D2): if this write fails, nothing is called.
  await db.insert(mdlCalls).values({ ...call, outcome: "started", costState: "pending" });

  const event = { clientId, subjectType: "model_call", subjectId: turnId } as const;
  let row: CallRow;
  let embeddings: number[][] | undefined;
  let failure: ModelCallError | undefined;
  const timeout = AbortSignal.timeout(timeoutMs);
  const startedAt = now();
  try {
    const openrouter = createOpenRouter({ apiKey, baseURL: transport.baseURL, compatibility: "strict" });
    const result = await embedMany({
      model: openrouter.textEmbeddingModel(input.model, {
        // The embedding settings type has no zdr, and extraBody is merged over the settings.
        extraBody: { dimensions, provider: providerPreferences(input.privacy, input.provider) },
      }),
      values: input.values,
      maxRetries: 0,
      abortSignal: input.abortSignal ? AbortSignal.any([input.abortSignal, timeout]) : timeout,
    });

    const metadata = result.providerMetadata?.openrouter;
    const body = result.responses?.[0]?.body;
    const costUsd = isRecord(metadata) && isRecord(metadata.usage) ? boundedCost(metadata.usage.cost) : null;
    // embedMany already fails on a different number of vectors than values.
    const ordered = inValueOrder(result.embeddings, body);
    const failedWith = ordered === null ? "order_mismatch" : ordered.every((vector) => isVector(vector, dimensions)) ? null : "dimensions_mismatch";
    row = {
      ...call,
      outcome: failedWith === null ? "completed" : "failed",
      // The `embd-…` id of an embedding is not valid for /generation, so there is none to keep.
      modelUsed: isRecord(body) ? boundedName(body.model) : null,
      providerName: isRecord(metadata) ? boundedName(metadata.provider) : null,
      inputTokens: boundedCount(result.usage.tokens),
      outputTokens: 0,
      costUsd,
      costState: costUsd !== null ? "known" : "unavailable",
      errorCode: failedWith,
      settledAt: new Date(),
      ...timingSince(startedAt, now()),
    };
    if (failedWith === null && ordered !== null) embeddings = ordered;
    else failure = new ModelCallError(failedWith ?? "order_mismatch");
  } catch (error) {
    const aborted = input.abortSignal?.aborted === true;
    const errorCode = aborted ? "aborted" : timeout.aborted ? "timeout" : modelErrorCode(error);
    row = { ...call, outcome: aborted ? "aborted" : "failed", costState: "unavailable", errorCode: aborted ? null : errorCode, settledAt: new Date(), ...timingSince(startedAt, now()) };
    failure = new ModelCallError(errorCode);
  }

  try {
    await upsertCalls(db, [row]);
  } catch (error) {
    // The vectors were paid for and are returned anyway; only this call's cost record is lost (MDL-D10).
    await safeRecord({ level: "error", code: "models.record_failed", ...event, data: { botId, errorCode: safeErrorCode(error) } }, db);
    if (!embeddings) throw failure;
    return { turnId, embeddings, usage: { tokens: row.inputTokens ?? null, costUsd: row.costUsd ?? null } };
  }

  if (row.outcome === "failed") {
    await safeRecord({ level: "error", code: "models.call_failed", ...event, data: { botId, step: 0, errorCode: row.errorCode ?? null } }, db);
  } else if (row.outcome === "completed" && row.costState === "unavailable") {
    await safeRecord({ level: "warn", code: "models.cost_unavailable", ...event, data: { botId, step: 0 } }, db);
  }
  if (!embeddings) throw failure;
  return { turnId, embeddings, usage: { tokens: row.inputTokens ?? null, costUsd: row.costUsd ?? null } };
}

/**
 * The vectors in the order of the values. The API says which value each one answers (`data[].index`) and
 * may list them in any order; a response that does not say, or says it twice, cannot be trusted: null.
 */
function inValueOrder(vectors: number[][], body: unknown): number[][] | null {
  const data = isRecord(body) && Array.isArray(body.data) ? body.data : undefined;
  if (data?.length !== vectors.length) return null;
  const ordered: number[][] = [];
  for (const [position, item] of data.entries()) {
    const index = isRecord(item) ? item.index : undefined;
    const vector = vectors[position];
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= vectors.length || ordered[index] !== undefined || vector === undefined) return null;
    ordered[index] = vector;
  }
  return ordered;
}

const isVector = (vector: unknown, dimensions: number): boolean =>
  Array.isArray(vector) && vector.length === dimensions && vector.every((value) => typeof value === "number" && Number.isFinite(value));
