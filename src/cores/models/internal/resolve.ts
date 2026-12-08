import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Executor } from "@/platform/db";
import { record, type IdRecord } from "@/platform/events";
import { parseRecord } from "@/platform/events/codes";

import { mdlCalls } from "../schema";
import { GENERATION_ID, upsertCalls } from "./calls";
import { MissingApiKeyError } from "./errors";
import { envTransport, type Transport } from "./transport";

interface Deps {
  db: Executor;
  transport: Transport;
}

const payloadSchema = z.strictObject({
  turnId: z.uuid(),
  step: z.int().min(0),
  generationId: z.string().regex(GENERATION_ID),
});

const count = z.int().nonnegative().nullish();

// GET /generation wraps its fields in `data`; anything else in it is ignored.
const generationSchema = z.object({
  data: z.object({
    model: z.string().min(1).nullish(),
    provider_name: z.string().min(1).nullish(),
    total_cost: z.number().nonnegative().nullish(),
    native_tokens_prompt: count,
    native_tokens_completion: count,
    tokens_prompt: count,
    tokens_completion: count,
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
  return resolveCallWith(data, { db: getDb(), transport: envTransport() });
}

/**
 * Completes a step from OpenRouter's GET /generation: fills the model, provider,
 * tokens and cost that are missing, creating the step row from step 0's
 * attribution when settlement never wrote it. Idempotent: a step that is
 * already complete is left alone, and the merge never overwrites settled data.
 * Throws when the generation is not ready, so pg-boss retries with backoff.
 */
export async function resolveCallWith(data: IdRecord, { db, transport }: Deps): Promise<void> {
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
  if (row?.costState === "known" && row.modelUsed !== null && row.providerName !== null) return;
  if (!transport.apiKey) throw new MissingApiKeyError();

  const response = await fetch(`${transport.baseURL}/generation?id=${encodeURIComponent(generationId)}`, {
    headers: { authorization: `Bearer ${transport.apiKey}` },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  const base = {
    turnId,
    step,
    clientId: first.clientId,
    botId: first.botId,
    conversationId: first.conversationId,
    purpose: first.purpose,
    keyMode: first.keyMode,
    modelRequested: first.modelRequested,
    generationId,
    outcome: "started",
  } as const;

  // 404 is what OpenRouter answers until the generation is indexed.
  if (response.status === 404 || response.status === 408 || response.status === 429 || response.status >= 500) {
    await response.body?.cancel();
    throw new GenerationNotReadyError(`http_${response.status}`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    await upsertCalls(db, [{ ...base, costState: "unavailable" }]);
    await record(
      {
        level: "warn",
        code: "models.cost_unavailable",
        clientId: first.clientId,
        subjectType: "model_call",
        subjectId: turnId,
        data: { botId: first.botId, step, errorCode: `http_${response.status}` },
      },
      db,
    );
    return;
  }

  const parsed = generationSchema.safeParse(await response.json());
  const generation = parsed.success ? parsed.data.data : undefined;
  if (generation?.total_cost == null) throw new GenerationNotReadyError("generation_incomplete");
  await upsertCalls(db, [
    {
      ...base,
      modelUsed: generation.model ?? null,
      providerName: generation.provider_name ?? null,
      inputTokens: generation.native_tokens_prompt ?? generation.tokens_prompt ?? null,
      outputTokens: generation.native_tokens_completion ?? generation.tokens_completion ?? null,
      costUsd: String(generation.total_cost),
      costState: "known",
    },
  ]);
}