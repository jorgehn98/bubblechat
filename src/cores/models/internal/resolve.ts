import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { getEnv } from "@/platform/config/env";
import { getDb, type Executor } from "@/platform/db";
import { record, type IdRecord } from "@/platform/events";
import { parseRecord } from "@/platform/events/codes";

import { mdlCalls } from "../schema";
import { boundedCost, boundedCount, boundedName, GENERATION_ID, upsertCalls } from "./calls";
import { MissingApiKeyError } from "./errors";
import { transportForMode, type Transport } from "./transport";

interface Deps {
  db: Executor;
  /** Where to look the generation up; by default the key the call was made with (the row's key mode). */
  transport?: Transport;
}

const payloadSchema = z.strictObject({
  turnId: z.uuid(),
  step: z.int().min(0),
  generationId: z.string().regex(GENERATION_ID),
});

// Only the cost is required; any other field that is missing or malformed is
// simply not filled. The bounds of the columns are applied afterwards.
const tolerant = z.unknown().catch(null);
const generationSchema = z.object({
  data: z.object({
    total_cost: z.number().nonnegative().nullish(),
    model: tolerant,
    provider_name: tolerant,
    native_tokens_prompt: tolerant,
    native_tokens_completion: tolerant,
    tokens_prompt: tolerant,
    tokens_completion: tolerant,
  }),
});

const LOOKUP_TIMEOUT_MS = 10_000;

/** The lookup should be retried later; `code` is an HTTP status or a short code. */
class GenerationNotReadyError extends Error {
  constructor(readonly code: string) {
    super(`Generation not ready: ${code}`);
    this.name = "GenerationNotReadyError";
  }
}

/** Handler of the models.settle-call job. */
export function resolveCall(data: IdRecord): Promise<void> {
  return resolveCallWith(data, { db: getDb() });
}

/**
 * Completes a step from OpenRouter's GET /generation: fills the model, provider,
 * tokens and cost that are missing, creating the step row from step 0's
 * attribution when settlement never wrote it. Idempotent: a step that is
 * already complete is left alone, and the merge never overwrites settled data.
 * Throws when the generation is not ready, so pg-boss retries with backoff.
 */
export async function resolveCallWith(data: IdRecord, { db, transport: given }: Deps): Promise<void> {
  const { turnId, step, generationId } = parseRecord(payloadSchema, data, `payload of models.settle-call`);
  const rows = await db
    .select()
    .from(mdlCalls)
    .where(and(eq(mdlCalls.turnId, turnId), inArray(mdlCalls.step, [0, step])));
  const first = rows.find((row) => row.step === 0);
  if (!first) {
    // Step 0 is written before any model call; without it there is nothing to attribute the cost to.
    console.error(`Model call ${turnId} has no step 0 row; step ${step} not settled`);
    return;
  }
  const row = rows.find((candidate) => candidate.step === step);
  if (row?.generationId && row.generationId !== generationId) {
    console.error(`Model call ${turnId} step ${step} belongs to another generation; ${generationId} not settled`);
    return;
  }
  if (row?.costState === "known" && row.modelUsed !== null && row.providerName !== null) return;
  // /generation answers only to the key that made the call: the row's mode picks it, whatever the account's status now.
  const transport = given ?? (await transportForMode(first.keyMode, first.clientId, db));
  if (!transport.apiKey) throw new MissingApiKeyError();

  const lookup = (key: string) =>
    fetch(`${transport.baseURL}/generation?id=${encodeURIComponent(generationId)}`, {
      headers: { authorization: `Bearer ${key}` },
      // The key goes in the header: never let a redirect carry it to another host.
      redirect: "error",
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
  let response = await lookup(transport.apiKey);
  // A client key may not see its own generation (a 404 that does not clear, 2026-12-09, MDL-D15): ask once more
  // with the management key, which sees the whole account. Whatever it answers goes through the rules below.
  const management = getEnv().OPENROUTER_MANAGEMENT_KEY;
  if (first.keyMode === "client" && management && (response.status === 404 || response.status === 401 || response.status === 403)) {
    await response.body?.cancel();
    response = await lookup(management);
  }
  const base = {
    turnId,
    step,
    clientId: first.clientId,
    botId: first.botId,
    conversationId: first.conversationId,
    appearanceId: first.appearanceId,
    purpose: first.purpose,
    keyMode: first.keyMode,
    modelRequested: first.modelRequested,
    generationId,
    outcome: "started",
  } as const;
  const markUnavailable = async (errorCode: string) => {
    await upsertCalls(db, [{ ...base, costState: "unavailable" }]);
    await record(
      {
        level: "warn",
        code: "models.cost_unavailable",
        clientId: first.clientId,
        subjectType: "model_call",
        subjectId: turnId,
        data: { botId: first.botId, step, errorCode },
      },
      db,
    );
  };

  // 404 is what OpenRouter answers until the generation is indexed.
  if (response.status === 404 || response.status === 408 || response.status === 429 || response.status >= 500) {
    await response.body?.cancel();
    throw new GenerationNotReadyError(`http_${response.status}`);
  }
  // A client key that /generation refuses (401, 403) is a key that is not usable right now (disabled, or being
  // replaced), not a cost that will never be known: retry, and if the key never comes back the cost stays pending (MDL-D14).
  if (first.keyMode === "client" && (response.status === 401 || response.status === 403)) {
    await response.body?.cancel();
    throw new GenerationNotReadyError(`http_${response.status}`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    await markUnavailable(`http_${response.status}`);
    return;
  }

  const parsed = generationSchema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw new GenerationNotReadyError("generation_invalid");
  const generation = parsed.data.data;
  if (generation.total_cost == null) throw new GenerationNotReadyError("generation_incomplete");
  const costUsd = boundedCost(generation.total_cost);
  if (costUsd === null) {
    await markUnavailable("cost_out_of_range");
    return;
  }
  await upsertCalls(db, [
    {
      ...base,
      modelUsed: boundedName(generation.model),
      providerName: boundedName(generation.provider_name),
      inputTokens: boundedCount(generation.native_tokens_prompt) ?? boundedCount(generation.tokens_prompt),
      outputTokens: boundedCount(generation.native_tokens_completion) ?? boundedCount(generation.tokens_completion),
      costUsd,
      costState: "known",
    },
  ]);
}