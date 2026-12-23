import { randomUUID } from "node:crypto";

import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { stepCountIs, streamText, ToolChoiceViolationError, wrapLanguageModel, type FinishReason } from "ai";

import { getDb, safeErrorCode, type Db } from "@/platform/db";
import { parseRecord } from "@/platform/events/codes";

import { mdlCalls } from "../schema";
import { capReachedWith } from "./budget";
import { boundedCost, boundedCount, boundedName, GENERATION_ID, monotonicClock, queueSettle, safeRecord, timingSince, upsertCalls, type CallRow, type CallTiming } from "./calls";
import { isRecord, MissingApiKeyError, ModelCallError, modelErrorCode } from "./errors";
import { chatInputSchema, TOOL_NAME, type ChatInput } from "./input";
import { providerPreferences } from "./routing";
import { faithfulToolCalls } from "./tool-call-stream";
import { createToolRuntime } from "./tools";
import { transportFor, type Transport } from "./transport";

export type CallOutcome = "completed" | "aborted" | "failed";

export interface CallResult {
  turnId: string;
  outcome: CallOutcome;
  /** Every text delta received, in order. */
  text: string;
  /**
   * Why the model stopped in its last finished step; null if no step finished. A `completed` call
   * with `length`, `content-filter` or `error` was cut by the provider: its text is not a whole answer.
   */
  finishReason: FinishReason | null;
  /** The model that answered the last finished step (a fallback may have), if OpenRouter said which. */
  model: string | null;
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
  /** Which key and endpoint to use; by default the client's own (`transportFor`). Tests pass a fake. */
  transport?: Transport;
  /** Monotonic clock for step latencies; tests pass a fake. */
  now?: () => number;
  /** The streaming implementation; tests inject one that fails synchronously. */
  stream?: typeof streamText;
}

type CallAttribution = Pick<CallRow, "turnId" | "clientId" | "botId" | "conversationId" | "appearanceId" | "purpose" | "keyMode" | "modelRequested">;

/** What one step reported: generation id, model and provider come from the raw chunks. */
interface LiveStep {
  generationId?: string;
  model?: string;
  provider?: string;
  error?: unknown;
}

/** A tool call the SDK refused before it reached the spec: unknown tool, input that fails its schema, or a step told to use none. */
interface RejectedCall {
  step: number;
  toolName?: string;
}

// An event per rejected call, capped so a model that keeps sending bad calls cannot flood the log.
const MAX_REJECTION_EVENTS = 10;

interface StepResult {
  step: number;
  outcome: CallOutcome;
  live: LiveStep;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: string | null;
  timing: CallTiming;
}

/**
 * Streams a chat completion through OpenRouter and records one mdl_calls row per
 * step. The step 0 row is written before the model is called; settlement runs
 * once, after the stream ends, fails or is aborted, in its own write. The key is the client's own, or the instance's if it has no account (MDL-D14).
 */
export function streamChat(input: ChatInput, db?: Db): Promise<ChatStream> {
  return startChat(input, { db: db ?? getDb() });
}

export async function startChat(rawInput: ChatInput, { db, transport: given, now = monotonicClock, stream = streamText }: Deps): Promise<ChatStream> {
  const input = parseRecord(chatInputSchema, rawInput, "chat input");
  const transport = given ?? (await transportFor(input.clientId, db));
  const { apiKey } = transport;
  if (!apiKey) throw new MissingApiKeyError();

  const turnId = randomUUID();
  const call = {
    turnId,
    clientId: input.clientId,
    botId: input.botId,
    conversationId: input.conversationId ?? null,
    appearanceId: input.appearanceId ?? null,
    purpose: input.purpose,
    keyMode: transport.keyMode,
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
  // Start of each step, by step number: prepareStep is the fallback, onStepStart is the real start.
  const stepStarts = new Map<number, number>();
  // End of each model response, before client-side tools run (onLanguageModelCallEnd).
  const stepEnds = new Map<number, number>();
  // The SDK's call id is per streamText call; steps run one after another, so it maps to the step now running.
  const callSteps = new Map<string, number>();
  // First non-empty text delta of each step, by step number.
  const stepFirstTokens = new Map<number, number>();
  const callStartedAt = now();
  let signal: AbortSignal;
  let result: ReturnType<typeof streamText>;
  let toolRuntime: ReturnType<typeof createToolRuntime> | undefined;
  try {
    signal = input.abortSignal ? AbortSignal.any([abort.signal, input.abortSignal]) : abort.signal;
    const openrouter = createOpenRouter({ apiKey, baseURL: transport.baseURL, compatibility: "strict" });
    toolRuntime = input.tools?.length ? createToolRuntime(input.tools, turnId, signal) : undefined;
    result = stream({
      model: wrapLanguageModel({
        middleware: faithfulToolCalls,
        model: openrouter(input.model.primary, {
          models: input.model.fallbacks,
          // The data policy and the bot's pinned provider (MDL-D5, MDL-D27).
          provider: providerPreferences(input.privacy, input.model.provider),
          // Automatic prompt caching (MDL-D26): Anthropic-style providers cache the conversation up to its last block; the rest ignore it.
          cache_control: { type: "ephemeral" },
          // `extraBody` goes into the request as it is, which the SDK's types do not allow for these: its plugins have no
          // `context-compression`, its `reasoning.effort` no "max" and its chat settings no `session_id`.
          extraBody: {
            // A conversation that does not fit the model is OpenRouter's to fit: it removes or truncates from the middle (AGT-D4).
            plugins: [{ id: "context-compression" }],
            ...(input.reasoningEffort ? { reasoning: { effort: input.reasoningEffort } } : {}),
            // The conversation is the session OpenRouter's sticky routing keys on: every request of it reaches the provider that holds its cache.
            ...(input.conversationId === undefined ? {} : { session_id: input.conversationId }),
          },
        }),
      }),
      instructions: input.instructions,
      messages: input.messages,
      ...(input.maxOutputTokens === undefined ? {} : { maxOutputTokens: input.maxOutputTokens }),
      ...(toolRuntime
        ? {
            tools: toolRuntime.sdkTools,
            // Without a step cap the loop goes on while the model asks for tools and ends when it answers in text. A step the
            // provider cut (`other` with tool calls, MDL-D24) ends it too: asking again could be cut again, without end.
            stopWhen: [stepWasCut, ...(input.maxSteps === undefined ? [] : [stepCountIs(input.maxSteps)])],
            prepareStep: async ({ stepNumber, steps }: { stepNumber: number; steps: readonly { providerMetadata?: unknown }[] }) => {
              // Every step has its row before its request (MDL-D2); if this write fails, the step is not made.
              if (stepNumber > 0) {
                await db.insert(mdlCalls).values({ ...call, step: stepNumber, outcome: "started", costState: "pending" }).onConflictDoNothing();
                startedSteps = Math.max(startedSteps, stepNumber + 1);
                stepStarts.set(stepNumber, now());
              }
              // With a step cap, its last step must answer with text: another tool call would end the call with none.
              if (input.maxSteps !== undefined && stepNumber === input.maxSteps - 1) return { toolChoice: "none" as const };
              // A bot with a spend cap that the turn itself has just reached answers without tools: the cap is
              // checked at the start of the turn, and a loop of tool steps would otherwise pass it.
              return stepNumber > 0 && (await spendCapReached(db, input.botId, steps)) ? { toolChoice: "none" as const } : undefined;
            },
          }
        : {}),
      abortSignal: signal,
      // OpenRouter already falls back across models and providers; SDK retries would only delay the error.
      maxRetries: 0,
      // Raw chunks carry the generation id of a step cut short, which never gets a finish-step part.
      include: { rawChunks: true },
      // The SDK's default logs the whole error, whose request body holds the prompt and messages.
      onError: ({ error }) => {
        console.error(`Model call ${turnId} stream error: ${modelErrorCode(error)}`);
      },
      onStepStart: ({ stepNumber, callId }) => {
        startedSteps = Math.max(startedSteps, stepNumber + 1);
        stepStarts.set(stepNumber, now());
        callSteps.set(callId, stepNumber);
      },
      // Fires after the model response is parsed and before client-side tools execute, so their time is excluded.
      onLanguageModelCallEnd: ({ callId }) => {
        const stepNumber = callSteps.get(callId);
        if (stepNumber !== undefined) stepEnds.set(stepNumber, now());
      },
    });
  } catch (error) {
    const live = { error };
    const timing = timingSince(callStartedAt, now());
    await settle(db, call, "failed", [{ step: 0, outcome: "failed", live, inputTokens: null, outputTokens: null, costUsd: null, timing }], error);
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
    const rejected: RejectedCall[] = [];
    let text = "";
    let finishReason: FinishReason | null = null;
    let model: string | null = null;
    let firstError: unknown;
    // Text goes to the result and, while the consumer is there, to the stream.
    const emit = (piece: string) => {
      text += piece;
      if (!consumerGone) {
        pending.push(piece);
        notify();
      }
    };
    // Tool calls of the running step in call order, and whether model text must start after a blank line.
    let stepCalls: string[] = [];
    let separateNextText = false;
    // Of the running step: whether the model wrote something, and whether it also asked for a tool it was told not to.
    let stepHasText = false;
    let refusedCall = false;
    // The text tools asked to append goes after everything the model said in that step, in call order.
    const appendStepText = () => {
      const calls = stepCalls;
      stepCalls = [];
      for (const toolCallId of calls) {
        const appendText = toolRuntime?.takeAppend(toolCallId);
        if (appendText === undefined) continue;
        emit(text === "" ? appendText : `\n\n${appendText}`);
        separateNextText = true;
      }
    };
    try {
      for await (const part of result.stream) {
        if (part.type === "raw") observeRaw(live, part.rawValue);
        else if (part.type === "text-delta") {
          if (part.text === "") continue;
          const stepNumber = steps.length;
          if (!stepFirstTokens.has(stepNumber)) stepFirstTokens.set(stepNumber, now());
          stepHasText ||= part.text.trim() !== "";
          emit(separateNextText ? `\n\n${part.text}` : part.text);
          separateNextText = false;
        } else if (part.type === "tool-call") stepCalls.push(part.toolCallId);
        else if (part.type === "tool-error" && !toolRuntime?.wasRun(part.toolCallId)) {
          rejected.push({ step: steps.length, ...(TOOL_NAME.test(part.toolName) ? { toolName: part.toolName } : {}) });
        } else if (part.type === "error" && stepHasText && ToolChoiceViolationError.isInstance(part.error)) {
          // The step was told to answer in text, did, and asked for a tool as well: the SDK ran nothing and the answer stands (MDL-D9).
          refusedCall = true;
          rejected.push({ step: steps.length });
        } else if (part.type === "error") {
          live.error ??= part.error;
          firstError ??= part.error;
        } else if (part.type === "finish-step") {
          // The model's text after a tool step starts on its own paragraph even when the tools added none.
          const calledTools = stepCalls.length > 0;
          appendStepText();
          if (calledTools && text !== "") separateNextText = true;
          // The provider's SDK gives `other` both to OpenRouter's `error` and to a stream that ended
          // without a reason: neither finished. A reason of a model's own (`eos`…) stays `other`.
          finishReason = part.finishReason === "other" && (part.rawFinishReason ?? "error") === "error" ? "error" : part.finishReason;
          // The SDK says `error` for a refused call. Only a step that ended by itself is whole: `length`, say, stays a cut.
          if (refusedCall && (part.rawFinishReason === "tool_calls" || part.rawFinishReason === "stop")) finishReason = "tool-calls";
          refusedCall = false;
          stepHasText = false;
          model = live.model ?? null;
          const usage = part.providerMetadata?.openrouter?.usage;
          const stepNumber = steps.length;
          const endedAt = stepEnds.get(stepNumber) ?? now();
          steps.push({
            step: stepNumber,
            outcome: live.error === undefined ? "completed" : "failed",
            live,
            inputTokens: boundedCount(part.usage.inputTokens),
            outputTokens: boundedCount(part.usage.outputTokens),
            costUsd: isRecord(usage) ? boundedCost(usage.cost) : null,
            timing: timingSince(stepStarts.get(stepNumber) ?? callStartedAt, endedAt, stepFirstTokens.get(stepNumber)),
          });
          live = {};
        }
      }
    } catch (error) {
      live.error ??= error;
      firstError ??= error;
    }

    // A step cut short has no finish-step; what its tools already asked to append still goes out.
    appendStepText();

    const outcome: CallOutcome = signal.aborted ? "aborted" : firstError === undefined ? "completed" : "failed";
    ended = outcome === "failed" ? { error: new ModelCallError(modelErrorCode(firstError)) } : {};
    notify();
    // The step that was running when the call ended, or step 0 if none finished.
    if (steps.length === 0 || startedSteps > steps.length) {
      const stepNumber = steps.length;
      const endedAt = stepEnds.get(stepNumber) ?? now();
      steps.push({
        step: stepNumber,
        outcome,
        live,
        inputTokens: null,
        outputTokens: null,
        costUsd: null,
        timing: timingSince(stepStarts.get(stepNumber) ?? callStartedAt, endedAt, stepFirstTokens.get(stepNumber)),
      });
    }
    await settle(db, call, outcome, steps, firstError, rejected);
    return { turnId, outcome, text, finishReason, model };
  };

  return { turnId, textStream, done: run() };
}

const stepWasCut = ({ steps }: { steps: readonly { finishReason: FinishReason }[] }) => steps.at(-1)?.finishReason === "other";

/** Whether the bot's spend cap is reached with the steps already done; a failed check lets the step go on. */
async function spendCapReached(db: Db, botId: string, steps: readonly { providerMetadata?: unknown }[]): Promise<boolean> {
  const costs = steps.flatMap(({ providerMetadata }) => {
    const usage = isRecord(providerMetadata) && isRecord(providerMetadata.openrouter) ? providerMetadata.openrouter.usage : undefined;
    const cost = isRecord(usage) ? boundedCost(usage.cost) : null;
    return cost === null ? [] : [cost];
  });
  try {
    return await capReachedWith(db, botId, costs);
  } catch (error) {
    console.error(`Spend cap check of bot ${botId} failed: ${safeErrorCode(error)}`);
    return false;
  }
}

function observeRaw(live: LiveStep, raw: unknown): void {
  if (!isRecord(raw)) return;
  if (typeof raw.id === "string" && GENERATION_ID.test(raw.id)) live.generationId = raw.id;
  live.model = boundedName(raw.model) ?? live.model;
  live.provider = boundedName(raw.provider) ?? live.provider;
}

const withGeneration = (rows: CallRow[]) =>
  rows.flatMap(({ step, generationId }) => (generationId ? [{ step, generationId }] : []));

/**
 * Records the outcome of every step. It never throws: if the write fails it
 * queues the resolve job for each step with a generation id and records an
 * event; anything that fails after that is logged with ids and codes only.
 */
async function settle(
  db: Db,
  call: CallAttribution,
  outcome: CallOutcome,
  steps: StepResult[],
  firstError: unknown,
  rejected: RejectedCall[] = [],
): Promise<void> {
  const { turnId, clientId, botId } = call;
  const event = { clientId, subjectType: "model_call", subjectId: turnId } as const;
  const settledAt = new Date();
  const rows: CallRow[] = steps.map(({ step, outcome: stepOutcome, live, inputTokens, outputTokens, costUsd, timing }) => ({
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
    ...timing,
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
  for (const { step, toolName } of rejected.slice(0, MAX_REJECTION_EVENTS)) {
    await safeRecord({ level: "warn", code: "models.tool_call_rejected", ...event, data: { botId, step, ...(toolName ? { toolName } : {}) } }, db);
  }
}