import { randomUUID } from "node:crypto";

import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { streamText } from "ai";

import { getDb, safeErrorCode, type Db } from "@/platform/db";
import { record, type EventInput } from "@/platform/events";
import { parseRecord } from "@/platform/events/codes";

import { mdlCalls } from "../schema";
import { boundedCost, boundedCount, boundedName, GENERATION_ID, queueSettle, upsertCalls, type CallRow } from "./calls";
import { isRecord, MissingApiKeyError, ModelCallError, modelErrorCode } from "./errors";
import { chatInputSchema, type ChatInput } from "./input";
import { envTransport, type Transport } from "./transport";

export type CallOutcome = "completed" | "aborted" | "failed";

export interface CallResult {
  turnId: string;
  outcome: CallOutcome;
  /** Every text delta received, in order. */
  text: string;
}

export interface ChatStream {
  turnId: string;
  /**
   * Text deltas in order. When the call fails it first delivers every delta
   * received, then errors with a ModelCallError; cancelling it aborts the call.
   */
  textStream: ReadableStream<string>;
  /** Resolves once the call is recorded; it never rejects. */
  done: Promise<CallResult>;
}

interface Deps {
  // The pool handle, never a transaction: one held across the stream would
  // also hold back the step 0 row that guarantees the call is recorded.
  db: Db;
  transport: Transport;
}

type CallAttribution = Pick<CallRow, "turnId" | "clientId" | "botId" | "conversationId" | "purpose" | "keyMode" | "modelRequested">;

/** What one step reported: generation id, model and provider come from the raw chunks. */
interface LiveStep {
  generationId?: string;
  model?: string;
  provider?: string;
  error?: unknown;
}

interface StepResult {
  step: number;
  outcome: CallOutcome;
  live: LiveStep;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: string | null;
}

/**
 * Streams a chat completion through OpenRouter and records one mdl_calls row per
 * step. The step 0 row is written before the model is called; settlement runs
 * once, after the stream ends, fails or is aborted, in its own write (core.md,
 * problem 6). Stage 1 always uses the instance key.
 */
export function streamChat(input: ChatInput, db?: Db): Promise<ChatStream> {
  return startChat(input, { db: db ?? getDb(), transport: envTransport() });
}

export async function startChat(rawInput: ChatInput, { db, transport }: Deps): Promise<ChatStream> {
  const input = parseRecord(chatInputSchema, rawInput, "chat input");
  const { apiKey } = transport;
  if (!apiKey) throw new MissingApiKeyError();

  const turnId = randomUUID();
  const call = {
    turnId,
    clientId: input.clientId,
    botId: input.botId,
    conversationId: input.conversationId ?? null,
    purpose: input.purpose,
    keyMode: "instance",
    modelRequested: input.model.primary,
  } satisfies CallAttribution;
  // No model call without a record (MDL-D2): if this write fails, nothing is called.
  await db.insert(mdlCalls).values({ ...call, step: 0, outcome: "started", costState: "pending" });

  // Deltas wait here until the consumer reads them, so an error never discards text already received.
  const pending: string[] = [];
  let ended: { error?: ModelCallError } | undefined;
  let wake: (() => void) | undefined;
  let consumerGone = false;
  const notify = () => {
    wake?.();
    wake = undefined;
  };
  // Written by the pump and by cancel while pull() waits, so it is read through a function.
  const hasNews = () => pending.length > 0 || ended !== undefined || consumerGone;

  const abort = new AbortController();
  let startedSteps = 0;
  let signal: AbortSignal;
  let result: ReturnType<typeof streamText>;
  try {
    signal = input.abortSignal ? AbortSignal.any([abort.signal, input.abortSignal]) : abort.signal;
    const openrouter = createOpenRouter({ apiKey, baseURL: transport.baseURL, compatibility: "strict" });
    result = streamText({
      model: openrouter(input.model.primary, {
        models: input.model.fallbacks,
        provider: {
          data_collection: input.privacy?.dataCollection ?? "deny",
          ...(input.privacy?.zdr ? { zdr: true } : {}),
        },
      }),
      instructions: input.instructions,
      messages: input.messages,
      maxOutputTokens: input.maxOutputTokens,
      abortSignal: signal,
      // OpenRouter already falls back across models and providers; SDK retries would only delay the error.
      maxRetries: 0,
      // Raw chunks carry the generation id of a step cut short, which never gets a finish-step part.
      include: { rawChunks: true },
      // The SDK's default logs the whole error, whose request body holds the prompt and messages.
      onError: ({ error }) => {
        console.error(`Model call ${turnId} stream error: ${modelErrorCode(error)}`);
      },
      onStepStart: ({ stepNumber }) => {
        startedSteps = Math.max(startedSteps, stepNumber + 1);
      },
    });
  } catch (error) {
    const live = { error };
    await settle(db, call, "failed", [{ step: 0, outcome: "failed", live, inputTokens: null, outputTokens: null, costUsd: null }], error);
    throw new ModelCallError(modelErrorCode(error));
  }

  const textStream = new ReadableStream<string>(
    {
      async pull(controller) {
        while (!hasNews()) await new Promise<void>((resolve) => (wake = resolve));
        if (consumerGone) return;
        const next = pending.shift();
        if (next !== undefined) controller.enqueue(next);
        else if (ended?.error) controller.error(ended.error);
        else controller.close();
      },
      cancel() {
        consumerGone = true;
        pending.length = 0;
        abort.abort();
        notify();
      },
    },
    // Pull only on demand: undelivered deltas stay in `pending`, ahead of any error.
    { highWaterMark: 0 },
  );

  const run = async (): Promise<CallResult> => {
    const steps: StepResult[] = [];
    let live: LiveStep = {};
    let text = "";
    let firstError: unknown;
    try {
      for await (const part of result.stream) {
        if (part.type === "raw") observeRaw(live, part.rawValue);
        else if (part.type === "text-delta") {
          text += part.text;
          if (!consumerGone) {
            pending.push(part.text);
            notify();
          }
        } else if (part.type === "error") {
          live.error ??= part.error;
          firstError ??= part.error;
        } else if (part.type === "finish-step") {
          const usage = part.providerMetadata?.openrouter?.usage;
          steps.push({
            step: steps.length,
            outcome: live.error === undefined ? "completed" : "failed",
            live,
            inputTokens: boundedCount(part.usage.inputTokens),
            outputTokens: boundedCount(part.usage.outputTokens),
            costUsd: isRecord(usage) ? boundedCost(usage.cost) : null,
          });
          live = {};
        }
      }
    } catch (error) {
      live.error ??= error;
      firstError ??= error;
    }

    const outcome: CallOutcome = signal.aborted ? "aborted" : firstError === undefined ? "completed" : "failed";
    ended = outcome === "failed" ? { error: new ModelCallError(modelErrorCode(firstError)) } : {};
    notify();
    // The step that was running when the call ended, or step 0 if none finished.
    if (steps.length === 0 || startedSteps > steps.length) {
      steps.push({ step: steps.length, outcome, live, inputTokens: null, outputTokens: null, costUsd: null });
    }
    await settle(db, call, outcome, steps, firstError);
    return { turnId, outcome, text };
  };

  return { turnId, textStream, done: run() };
}

function observeRaw(live: LiveStep, raw: unknown): void {
  if (!isRecord(raw)) return;
  if (typeof raw.id === "string" && GENERATION_ID.test(raw.id)) live.generationId = raw.id;
  live.model = boundedName(raw.model) ?? live.model;
  live.provider = boundedName(raw.provider) ?? live.provider;
}

const withGeneration = (rows: CallRow[]) =>
  rows.flatMap(({ step, generationId }) => (generationId ? [{ step, generationId }] : []));

/** Records an event; neither a failed write nor an invalid record stops the rest of settlement. */
async function safeRecord(event: EventInput, db: Db): Promise<void> {
  try {
    await record(event, db);
  } catch (error) {
    console.error(`Could not record event ${event.code} for model call ${event.subjectId}: ${safeErrorCode(error)}`);
  }
}

/**
 * Records the outcome of every step. It never throws: if the write fails it
 * queues the resolve job for each step with a generation id and records an
 * event; anything that fails after that is logged with ids and codes only.
 */
async function settle(db: Db, call: CallAttribution, outcome: CallOutcome, steps: StepResult[], firstError: unknown): Promise<void> {
  const { turnId, clientId, botId } = call;
  const event = { clientId, subjectType: "model_call", subjectId: turnId } as const;
  const settledAt = new Date();
  const rows: CallRow[] = steps.map(({ step, outcome: stepOutcome, live, inputTokens, outputTokens, costUsd }) => ({
    ...call,
    step,
    outcome: stepOutcome,
    modelUsed: live.model ?? null,
    providerName: live.provider ?? null,
    generationId: live.generationId ?? null,
    inputTokens,
    outputTokens,
    costUsd,
    costState: costUsd !== null ? "known" : live.generationId ? "pending" : "unavailable",
    errorCode: stepOutcome === "failed" ? modelErrorCode(live.error ?? firstError) : null,
    settledAt,
  }));

  try {
    await upsertCalls(db, rows);
  } catch (error) {
    await queueSettle(turnId, withGeneration(rows));
    await safeRecord({ level: "error", code: "models.record_failed", ...event, data: { botId, errorCode: safeErrorCode(error) } }, db);
    return;
  }
  // A step without its cost, provider or model gets them from /generation.
  await queueSettle(turnId, withGeneration(rows.filter((row) => row.costUsd === null || row.providerName === null || row.modelUsed === null)));
  if (outcome === "failed") {
    const failed = rows.find((row) => row.outcome === "failed");
    await safeRecord({ level: "error", code: "models.call_failed", ...event, data: { botId, step: failed?.step ?? 0, errorCode: failed?.errorCode ?? null } }, db);
  }
  // A failed step has its own event, and an aborted one without generation id is an ordinary cancellation.
  for (const row of rows) {
    if (row.costState === "unavailable" && row.outcome === "completed") {
      await safeRecord({ level: "warn", code: "models.cost_unavailable", ...event, data: { botId, step: row.step } }, db);
    }
  }
}