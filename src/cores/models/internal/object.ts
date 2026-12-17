import { randomUUID } from "node:crypto";

import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { generateText, NoObjectGeneratedError, NoOutputGeneratedError, Output, type StepResult, type ToolSet } from "ai";
import type { z } from "zod";

import { getDb, safeErrorCode, type Db } from "@/platform/db";
import { parseRecord } from "@/platform/events/codes";

import { mdlCalls } from "../schema";
import { boundedCost, boundedCount, boundedName, GENERATION_ID, monotonicClock, queueSettle, safeRecord, timingSince, upsertCalls, type CallRow, type CallTiming } from "./calls";
import { isRecord, MissingApiKeyError, ModelCallError, modelErrorCode } from "./errors";
import { objectInputSchema, type ObjectInput } from "./input";
import { providerPreferences } from "./routing";
import { transportFor, type Transport } from "./transport";

export interface ObjectResult<S extends z.ZodObject = z.ZodObject> {
  /** The id of the call in mdl_calls. */
  turnId: string;
  /** The model's answer, parsed and validated against the caller's schema. */
  object: z.output<S>;
}

interface Deps {
  db: Db;
  /** Which key and endpoint to use; by default the client's own (`transportFor`). Tests pass a fake. */
  transport?: Transport;
  /** Monotonic clock for the duration; tests pass a fake. */
  now?: () => number;
}

type CallAttribution = Pick<CallRow, "turnId" | "step" | "clientId" | "botId" | "conversationId" | "appearanceId" | "purpose" | "keyMode" | "modelRequested">;

/**
 * Asks the model for one object that satisfies a Zod schema, in a single OpenRouter request, and records it as
 * one mdl_calls row (purpose `analytics`). The row is written before the call and closed in a single write
 * after it, like `embed` (MDL-D2, MDL-D17). An answer that does not satisfy the schema is a failed call that
 * keeps its tokens and cost.
 */
export function generateObject<S extends z.ZodObject>(input: ObjectInput<S>, db?: Db): Promise<ObjectResult<S>> {
  return startObject(input, { db: db ?? getDb() });
}

export async function startObject<S extends z.ZodObject>(rawInput: ObjectInput<S>, { db, transport: given, now = monotonicClock }: Deps): Promise<ObjectResult<S>> {
  const input = parseRecord(objectInputSchema, rawInput, "object input");
  const { clientId, botId } = input;
  const transport = given ?? (await transportFor(clientId, db));
  const { apiKey } = transport;
  if (!apiKey) throw new MissingApiKeyError();

  const turnId = randomUUID();
  const call: CallAttribution = {
    turnId,
    step: 0,
    clientId,
    botId,
    conversationId: input.conversationId ?? null,
    appearanceId: input.appearanceId ?? null,
    purpose: input.purpose,
    keyMode: transport.keyMode,
    modelRequested: input.model,
  };
  // No model call without a record (MDL-D2): if this write fails, nothing is called.
  await db.insert(mdlCalls).values({ ...call, outcome: "started", costState: "pending" });

  const event = { clientId, subjectType: "model_call", subjectId: turnId } as const;
  // The SDK parses the answer after the step ends, and throws when it does not fit: the step is kept from here.
  let step: StepResult<ToolSet> | undefined;
  let object: z.output<S> | undefined;
  let outcome: CallRow["outcome"] = "completed";
  let errorCode: string | null = null;
  const startedAt = now();
  try {
    const openrouter = createOpenRouter({ apiKey, baseURL: transport.baseURL, compatibility: "strict" });
    const result = await generateText({
      model: openrouter(input.model, {
        // Only providers that support every parameter of the request, `response_format` with its JSON schema among them:
        // without it a provider that ignores structured output could still be chosen and answer free text (MDL-D17).
        provider: { ...providerPreferences(input.privacy, input.provider), require_parameters: true },
        // Groups the analysis with the conversation's chat requests in OpenRouter's logs (MDL-D26); `extraBody` because the chat settings have no `session_id`.
        ...(input.conversationId === undefined ? {} : { extraBody: { session_id: input.conversationId } }),
      }),
      instructions: input.system,
      prompt: input.prompt,
      output: Output.object({ schema: rawInput.schema }),
      // OpenRouter already falls back across providers; SDK retries would only delay the error.
      maxRetries: 0,
      abortSignal: input.abortSignal,
      // The response body is where the model that answered is, as in embed (MDL-D10).
      include: { responseBody: true },
      onStepEnd: (finished) => {
        step = finished;
      },
    });
    // Throws NoOutputGeneratedError when the answer was cut off or empty and there was nothing to parse.
    object = result.output as z.output<S>;
  } catch (error) {
    if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error)) {
      outcome = "failed";
      // A model that spends its output budget before it finishes (reasoning tokens count) is not one that answered badly (MDL-D17).
      errorCode = (step as StepResult<ToolSet> | undefined)?.finishReason === "length" ? "output_truncated" : "schema_mismatch";
    } else if (input.abortSignal?.aborted === true) {
      outcome = "aborted";
    } else {
      outcome = "failed";
      errorCode = modelErrorCode(error);
    }
  }

  const row = closingRow(call, step, outcome, errorCode, timingSince(startedAt, now()));
  const failure = object === undefined ? new ModelCallError(errorCode ?? "aborted") : undefined;
  try {
    await upsertCalls(db, [row]);
  } catch (error) {
    // The answer was paid for: it is returned, and the cost still reaches the row through the job when there is a generation id.
    await queueSettle(turnId, row.generationId ? [{ step: 0, generationId: row.generationId }] : []);
    await safeRecord({ level: "error", code: "models.record_failed", ...event, data: { botId, errorCode: safeErrorCode(error) } }, db);
    if (failure) throw failure;
    return { turnId, object: object as z.output<S> };
  }

  // A step without its cost, provider or model gets them from /generation (MDL-D3).
  if (row.generationId && (row.costUsd === null || row.providerName === null || row.modelUsed === null)) {
    await queueSettle(turnId, [{ step: 0, generationId: row.generationId }]);
  }
  if (row.outcome === "failed") {
    await safeRecord({ level: "error", code: "models.call_failed", ...event, data: { botId, step: 0, errorCode: row.errorCode ?? null } }, db);
  } else if (row.outcome === "completed" && row.costState === "unavailable") {
    await safeRecord({ level: "warn", code: "models.cost_unavailable", ...event, data: { botId, step: 0 } }, db);
  }
  if (failure) throw failure;
  return { turnId, object: object as z.output<S> };
}

/**
 * The row that closes the call. Whatever the step reported is kept even when the call failed: tokens and
 * cost were spent, and a schema mismatch is not a reason to lose them. No step (a refused request, an abort
 * before the answer) leaves the cost unavailable.
 */
function closingRow(
  call: CallAttribution,
  step: StepResult<ToolSet> | undefined,
  outcome: CallRow["outcome"],
  errorCode: string | null,
  timing: CallTiming,
): CallRow {
  const metadata = step?.providerMetadata?.openrouter;
  const body = step?.response.body;
  const costUsd = isRecord(metadata) && isRecord(metadata.usage) ? boundedCost(metadata.usage.cost) : null;
  // The SDK invents an id when OpenRouter sends none; only a real generation id is valid for /generation.
  const generationId = step !== undefined && GENERATION_ID.test(step.response.id) ? step.response.id : null;
  return {
    ...call,
    outcome,
    modelUsed: isRecord(body) ? boundedName(body.model) : null,
    providerName: isRecord(metadata) ? boundedName(metadata.provider) : null,
    generationId,
    inputTokens: step ? boundedCount(step.usage.inputTokens) : null,
    outputTokens: step ? boundedCount(step.usage.outputTokens) : null,
    costUsd,
    costState: costUsd !== null ? "known" : generationId ? "pending" : "unavailable",
    errorCode,
    settledAt: new Date(),
    ...timing,
  };
}
