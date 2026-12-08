import { randomUUID } from "node:crypto";

import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { streamText } from "ai";

import { getDb, safeErrorCode, type Executor } from "@/platform/db";
import { record } from "@/platform/events";
import { parseRecord } from "@/platform/events/codes";

import { mdlCalls } from "../schema";
import { GENERATION_ID, queueSettle, upsertCalls, type CallRow } from "./calls";
import { isRecord, MissingApiKeyError, ModelCallError, modelErrorCode } from "./errors";
import { chatInputSchema, type ChatInput } from "./input";
import { envTransport, type Transport } from "./transport";

export type CallOutcome = "completed" | "aborted" | "failed";

export interface CallResult {
  turnId: string;
  outcome: CallOutcome;
  /** Every text delta delivered, in order. */
  text: string;
}

export interface ChatStream {
  turnId: string;
  /** Text deltas in order. It errors with a ModelCallError when the call fails; cancelling it aborts the call. */
  textStream: ReadableStream<string>;
  /** Resolves once the call is recorded; it never rejects. */
  done: Promise<CallResult>;
}

interface Deps {
  db: Executor;
  transport: Transport;
}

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
export function streamChat(input: ChatInput, db?: Executor): Promise<ChatStream> {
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
  } satisfies Partial<CallRow>;
  // No model call without a record (MDL-D2): if this write fails, nothing is called.
  await db.insert(mdlCalls).values({ ...call, step: 0, outcome: "started", costState: "pending" });

  const abort = new AbortController();
  const signal = input.abortSignal ? AbortSignal.any([abort.signal, input.abortSignal]) : abort.signal;
  const openrouter = createOpenRouter({ apiKey, baseURL: transport.baseURL, compatibility: "strict" });
  let startedSteps = 0;
  const result = streamText({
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
    onStepStart: ({ stepNumber }) => {
      startedSteps = Math.max(startedSteps, stepNumber + 1);
    },
  });

  let output: ReadableStreamDefaultController<string> | undefined;
  let consumerGone = false;
  const textStream = new ReadableStream<string>({
    start(controller) {
      output = controller;
    },
    cancel() {
      consumerGone = true;
      abort.abort();
    },
  });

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
          if (!consumerGone) output?.enqueue(part.text);
        } else if (part.type === "error") {
          live.error ??= part.error;
          firstError ??= part.error;
        } else if (part.type === "finish-step") {
          const usage = part.providerMetadata?.openrouter?.usage;
          steps.push({
            step: steps.length,
            outcome: live.error === undefined ? "completed" : "failed",
            live,
            inputTokens: count(part.usage.inputTokens),
            outputTokens: count(part.usage.outputTokens),
            costUsd: isRecord(usage) ? decimal(usage.cost) : null,
          });
          live = {};
        }
      }
    } catch (error) {
      live.error ??= error;
      firstError ??= error;
    }

    const outcome: CallOutcome = signal.aborted ? "aborted" : firstError === undefined ? "completed" : "failed";
    if (!consumerGone) {
      if (outcome === "failed") output?.error(new ModelCallError(modelErrorCode(firstError)));
      else output?.close();
    }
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
  if (typeof raw.model === "string" && raw.model !== "") live.model = raw.model;
  if (typeof raw.provider === "string" && raw.provider !== "") live.provider = raw.provider;
}

const count = (value: number | undefined): number | null =>
  value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : null;

// JSON numbers arrive as doubles; their shortest string form is the decimal
// OpenRouter sent, and Postgres parses it (exponent included) without float math.
const decimal = (value: unknown): string | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? String(value) : null;

const withGeneration = (rows: CallRow[]) =>
  rows.flatMap(({ step, generationId }) => (generationId ? [{ step, generationId }] : []));

/**
 * Records the outcome of every step. It never throws: if the write fails it
 * records an event and queues the resolve job for each step with a generation
 * id, and if that fails too it logs ids and codes only.
 */
async function settle(
  db: Executor,
  call: Pick<CallRow, "turnId" | "clientId" | "botId" | "conversationId" | "purpose" | "keyMode" | "modelRequested">,
  outcome: CallOutcome,
  steps: StepResult[],
  firstError: unknown,
): Promise<void> {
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
    try {
      await upsertCalls(db, rows);
    } catch (error) {
      await record({ level: "error", code: "models.record_failed", ...event, data: { botId, errorCode: safeErrorCode(error) } }, db);
      await queueSettle(turnId, withGeneration(rows));
      return;
    }
    if (outcome === "failed") {
      const failed = rows.find((row) => row.outcome === "failed");
      await record({ level: "error", code: "models.call_failed", ...event, data: { botId, step: failed?.step ?? 0, errorCode: failed?.errorCode ?? null } }, db);
    }
    for (const row of rows) {
      if (row.costState === "unavailable" && row.outcome !== "failed") {
        await record({ level: "warn", code: "models.cost_unavailable", ...event, data: { botId, step: row.step } }, db);
      }
    }
    // A step without its cost, provider or model gets them from /generation.
    await queueSettle(turnId, withGeneration(rows.filter((row) => row.costUsd === null || row.providerName === null || row.modelUsed === null)));
  } catch (error) {
    console.error(`Model call ${turnId} settlement failed: ${safeErrorCode(error)}`);
  }
}