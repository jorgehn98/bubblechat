import type { z } from "zod";

import { ConversationsStoreError, recordToolCall } from "@/cores/conversations";
import type { ToolSpec } from "@/cores/models";
import { safeErrorCode } from "@/platform/db";
import { record } from "@/platform/events";

// Limits of the tool loop of one turn (AGT-D8).
export const MAX_STEPS = 5;
export const MAX_TOOL_CALLS = 8;
export const MAX_OUTPUT_CHARS = 8000;
/** What all the wrapped outputs of one turn may add up to; each output also stays under MAX_OUTPUT_CHARS. */
export const MAX_TURN_OUTPUT_CHARS = 16_000;
/** Below this much room left, an output no longer gets a useful wrapper: it is left out instead. */
const MIN_OUTPUT_ROOM = 200;
/** The most JSON that `conversations.recordToolCall` accepts as the input of a call. */
const MAX_RECORDED_INPUT_CHARS = 4000;
/** The answer of a conversation deleted while its turn was running: expected, not an error. */
const FOREIGN_KEY_VIOLATION = "23503";
const CHECK_VIOLATION = "23514";

export interface AgentToolContext {
  /** Aborted when the turn is, and when this call outlives its time limit. */
  signal: AbortSignal;
  conversationId: string;
  clientId: string;
  botId: string;
}

/** A tool of the agent: `agent` turns each one into a `models.ToolSpec` that limits, wraps and records its calls. */
export interface AgentTool<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  inputSchema: S;
  run(input: z.output<S>, context: AgentToolContext): Promise<{ data: unknown; appendText?: string; resultCount?: number }>;
  /**
   * What of the input is stored with the call in the conversation's log, which the client can read. Each
   * tool decides: the input is never stored without passing through here. `null` or `undefined` stores
   * nothing; a throw stores a marker.
   */
  recordInput(input: z.output<S>): unknown;
}

export type ToolCallCode = "timeout" | "call_limit" | "tool_failed";

/**
 * What the model reads of a tool's result, always marked as untrusted content. A result whose JSON
 * goes over `limit` becomes the start of that JSON as a string, so the whole stays within it.
 */
export function wrapOutput(source: string, data: unknown, limit = MAX_OUTPUT_CHARS): Record<string, unknown> {
  const wrapped = { source, untrusted: true, data };
  if (JSON.stringify(wrapped).length <= limit) return wrapped;

  // Quotes and backslashes of the cut JSON are escaped again as a string: shorten until the total fits.
  const json = JSON.stringify(data);
  let kept = limit;
  for (;;) {
    let cut = json.slice(0, Math.max(kept, 0));
    if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
    const truncated = { source, untrusted: true, truncated: true, data: cut };
    const excess = JSON.stringify(truncated).length - limit;
    if (excess <= 0 || cut === "") return truncated;
    kept = cut.length - excess;
  }
}

/** The input as stored with a call: what the tool says to keep, or a marker when it fails or does not fit. */
function recordedInput<S extends z.ZodType>(tool: AgentTool<S>, input: z.output<S>): unknown {
  let value: unknown;
  try {
    value = tool.recordInput(input) ?? null;
  } catch {
    return { omitted: "redaction_failed" };
  }
  try {
    const json = JSON.stringify(value);
    if (json === undefined) return { omitted: "not_json" };
    return json.length > MAX_RECORDED_INPUT_CHARS ? { omitted: "too_long" } : value;
  } catch {
    return { omitted: "not_json" };
  }
}

/**
 * Runs `start` unless `signal` is already aborted, and rejects when it aborts, so a tool that ignores
 * its signal is cut off too. The work's own outcome is always observed, so a late rejection is not unhandled.
 */
function untilAborted<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve()
      .then(start)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

interface CallRecord {
  turnId: string;
  name: string;
  status: "ok" | "error";
  code?: ToolCallCode;
  durationMs: number;
  input: unknown;
  resultCount?: number | undefined;
}

/**
 * The agent's tools as the specs `models` runs. Calls share one budget (`MAX_TOOL_CALLS` and
 * `MAX_TURN_OUTPUT_CHARS`, per call to this function: build the specs of each turn once). Every call
 * that reaches `execute` is recorded in its own write before the result goes back to the model, except
 * the second and later ones over the call limit, which would only fill the log; a call the SDK rejects
 * (unknown tool, input that fails the schema) never gets here. A recording that fails never changes what
 * the model gets: it leaves an event and the turn goes on.
 */
export function toToolSpecs(tools: readonly AgentTool[], turn: Omit<AgentToolContext, "signal">, toolTimeoutMs: number): ToolSpec[] {
  const { conversationId, clientId } = turn;
  let calls = 0;
  let outputChars = 0;

  const store = async (call: CallRecord) => {
    const row = { conversationId, ...call };
    try {
      try {
        await recordToolCall(row);
      } catch (error) {
        // The input has what the column cannot hold (U+0000, a lone surrogate, a size the check refuses): keep the call, drop the input.
        if (error instanceof ConversationsStoreError && error.code !== CHECK_VIOLATION) throw error;
        await recordToolCall({ ...row, input: { omitted: "unstorable" } });
      }
    } catch (error) {
      if (error instanceof ConversationsStoreError && error.code === FOREIGN_KEY_VIOLATION) return;
      const errorCode = safeErrorCode(error);
      console.error(`Tool call of conversation ${conversationId} was not recorded: ${errorCode}`);
      await record({ level: "error", code: "agent.tool_call_not_recorded", clientId, subjectType: "conversation", subjectId: conversationId, data: { errorCode } }).catch(() => {});
    }
  };

  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    async execute(input, { abortSignal, turnId }) {
      const started = performance.now();
      const recorded = recordedInput(tool, input);
      const finish = (call: Pick<CallRecord, "status" | "resultCount"> & { code?: ToolCallCode }) =>
        store({ turnId, name: tool.name, input: recorded, durationMs: Math.round(performance.now() - started), ...call });

      calls += 1;
      if (calls > MAX_TOOL_CALLS) {
        // Only the first one over the limit leaves a row; a model that keeps asking would fill the log.
        if (calls === MAX_TOOL_CALLS + 1) await finish({ status: "error", code: "call_limit" });
        throw new Error("call_limit");
      }

      const timeout = AbortSignal.timeout(toolTimeoutMs);
      const signal = AbortSignal.any([abortSignal, timeout]);
      let result: Awaited<ReturnType<AgentTool["run"]>>;
      let output: Record<string, unknown>;
      try {
        result = await untilAborted(() => tool.run(input, { ...turn, signal }), signal);
        const room = MAX_TURN_OUTPUT_CHARS - outputChars;
        output =
          room < MIN_OUTPUT_ROOM
            ? { source: tool.name, untrusted: true, omitted: "turn_output_limit" }
            : wrapOutput(tool.name, result.data, Math.min(MAX_OUTPUT_CHARS, room));
        if (room >= MIN_OUTPUT_ROOM) outputChars += JSON.stringify(output).length;
      } catch {
        await finish({ status: "error", code: timeout.aborted ? "timeout" : "tool_failed" });
        throw new Error("tool_failed");
      }
      const { resultCount, appendText } = result;
      await finish({ status: "ok", resultCount: typeof resultCount === "number" && Number.isSafeInteger(resultCount) && resultCount >= 0 ? resultCount : undefined });
      return { output, ...(appendText === undefined ? {} : { appendText }) };
    },
  }));
}