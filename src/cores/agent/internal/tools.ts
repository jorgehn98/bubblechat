import type { z } from "zod";

import { admitToolCall, ConversationsStoreError, recordToolCall } from "@/cores/conversations";
import type { JsonSchemaInput, ToolSpec } from "@/cores/models";
import { safeErrorCode } from "@/platform/db";
import { record } from "@/platform/events";

import type { NoticeGate } from "./builtin/notice";

// The steps, the calls and the time of a turn are the bot's optional limits (BOT-D12); what a tool returns reaches the model whole (AGT-D8).
/** The most JSON that `conversations.recordToolCall` accepts as the input of a call. */
const MAX_RECORDED_INPUT_CHARS = 4000;
/** What an external tool gets on top of the bot's tool timeout: `tools` applies it to the whole call and times out first, with its own classification and events. */
export const TOOL_TIMEOUT_GRACE_MS = 1000;
/** The answer of a conversation deleted while its turn was running: expected, not an error. */
const FOREIGN_KEY_VIOLATION = "23503";
const CHECK_VIOLATION = "23514";
/** What `cnv_tool_calls` accepts as the code of a call. */
const SAFE_CODE = /^[a-z0-9_.-]{1,64}$/;

/** What the model reads when the limit refuses a call: our own words, so not wrapped as untrusted content. */
const RATE_LIMITED_OUTPUT = {
  available: false,
  instruction: "No more tools can be used in this conversation for now. Do not call any tool again: tell the visitor that this cannot be done at the moment, or answer without it.",
};

/** What the model reads when an external tool with personal data meets a notice that was not shown before this turn. */
const NOTICE_REQUIRED_OUTPUT = {
  sent: false,
  noticeShown: true,
  instruction:
    "The privacy notice has just been shown to the visitor and nothing was sent. Ask the visitor to confirm the details, and call this tool again after they reply.",
};

export interface AgentToolContext {
  /** Aborted when the turn is, and when this call outlives the bot's tool timeout, if it has one. */
  signal: AbortSignal;
  /** The bot's tool timeout in ms, for the tools that run elsewhere and need to say it; absent when the bot has none. */
  timeoutMs?: number;
  /** The bot's limit on calls at once to each of its MCP servers; absent when the bot has none. */
  mcpConcurrentCalls?: number;
  conversationId: string;
  clientId: string;
  botId: string;
  appearanceId: string;
  /** The bot's language that fits the visitor's (`appearances.brandFor`): one of its active languages of `es`, `en`, `fr`, `pt`, `de` and `it`. */
  language: string;
  /** The `turn_id` of the model call that asked for this tool call, and the id of the call itself. */
  turnId: string;
  toolCallId: string;
  /** A test conversation of the panel (CNV-D18): the bot's webhook tools say so to the flow (TOL-D5). */
  test?: boolean;
}

/** A Zod schema, or a JSON Schema that is handed to the model as it is and validated by whoever runs the tool (MCP). */
export type AgentInputSchema = z.ZodType | JsonSchemaInput;

type InputOf<S extends AgentInputSchema> = S extends z.ZodType ? z.output<S> : unknown;

/** A tool of the agent: `agent` turns each one into a `models.ToolSpec` that limits, wraps and records its calls. */
export interface AgentTool<S extends AgentInputSchema = AgentInputSchema> {
  name: string;
  description: string;
  inputSchema: S;
  /**
   * Set on a call that may have effects outside: each call is counted by `conversations.admitToolCall` before `run`,
   * and a call over the limit never runs. `personalData` marks a tool that sends the visitor's data on: it also waits
   * for the contact notice of an earlier turn (AGT-D13) and counts in the tighter personal-data window.
   */
  limited?: { personalData: boolean };
  /**
   * A webhook or MCP tool of the bot. Once a call of it times out, or the network or its name resolution fails, no later
   * call of it runs in this turn (AGT-D16): the visitor is waiting in silence, and a second wait would pass what the widget waits.
   */
  external?: true;
  /**
   * `reportedError` says the tool ran and answered that it failed (MCP `isError`): the data still reaches the
   * model, wrapped, and the call is recorded as an error. A tool that cannot answer throws, optionally with a
   * `ToolFailure` that carries the code to record. `timeSavedMinutes` is only recorded: the model reads `data`.
   */
  run(input: InputOf<S>, context: AgentToolContext): Promise<{ data: unknown; appendText?: string; resultCount?: number; reportedError?: true; timeSavedMinutes?: number }>;
  /**
   * What of the input is stored with the call in the conversation's log, which the client can read. Each
   * tool decides: the input is never stored without passing through here. `null` or `undefined` stores
   * nothing; a throw stores a marker.
   */
  recordInput(input: InputOf<S>): unknown;
}

/**
 * Thrown by a tool whose call failed for a reason it can name: the code is what the conversation's log keeps (it
 * must match `^[a-z0-9_.-]{1,64}$`, or the call is recorded as `tool_failed`). The model never reads it, only that
 * the tool failed: a code can name a configuration problem.
 */
export class ToolFailure extends Error {
  constructor(readonly code: string) {
    super("tool_failed");
    this.name = "ToolFailure";
  }
}

/** The codes `agent` writes; a call of an external tool may also carry the code its destination gave. */
export type ToolCallCode = "timeout" | "cancelled" | "call_limit" | "tool_failed" | "rate_limited" | "notice_required" | "not_retried" | "tool_reported_error" | (string & {});

/** The failures of an external call that say its destination is not answering (a name that does not resolve in time included): another call would only wait again. */
const UNANSWERED: ReadonlySet<string> = new Set(["timeout", "network", "dns_failed"]);
/** What the model reads of a tool's result, always marked as untrusted content. It is not cut: a tool's own limits (an HTTP response's 64 KB) are the only ones. */
export function wrapOutput(source: string, data: unknown): Record<string, unknown> {
  return { source, untrusted: true, data };
}

/** The input as stored with a call: what the tool says to keep, or a marker when it fails or does not fit. */
function recordedInput<S extends AgentInputSchema>(tool: AgentTool<S>, input: InputOf<S>): unknown {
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
  timeSavedMinutes?: number | undefined;
}

/** The limits of a turn's tool loop that the bot may set (BOT-D12): none is applied unless it is given. */
export interface ToolLimits {
  /** How long a tool call may take. */
  toolTimeoutMs?: number | undefined;
  /** The most tool calls of the turn. */
  maxToolCalls?: number | undefined;
  /** The most calls at once to each MCP server of the bot, from every visitor. */
  mcpConcurrentCalls?: number | undefined;
}

/**
 * How long the turn waits for a tool, or undefined for no time limit: the bot's timeout, plus the grace for an
 * external tool, so the core that runs the call is the one that times out first.
 */
export const timeoutOf = (tool: Pick<AgentTool, "external">, toolTimeoutMs: number | undefined): number | undefined =>
  toolTimeoutMs === undefined ? undefined : toolTimeoutMs + (tool.external === true ? TOOL_TIMEOUT_GRACE_MS : 0);

/**
 * The agent's tools as the specs `models` runs. Calls share one budget (the bot's `maxToolCalls`, if it has one, per call
 * to this function: build the specs of each turn once). Every call
 * that reaches `execute` is recorded in its own write before the result goes back to the model, except
 * the second and later ones over the call limit or over the conversation's limit (`admitToolCall`), which
 * would only fill the log; a call the SDK rejects (unknown tool, input that fails the schema) never gets here.
 * A recording that fails never changes what the model gets: it leaves an event and the turn goes on.
 *
 * Order of a call: the turn's call count, then, for an `external` tool that did not answer
 * earlier in the turn, nothing more (`not_retried`); then, for a `limited` tool, the conversation's
 * limit, then, for one with personal data, the contact `notice` (a tool of that kind with no gate never runs),
 * then `run` within the tool's time, whose result is wrapped as untrusted content. A call the limit or the notice
 * stops never runs, so it never reaches the network; the model reads our own fixed words about it, not an error.
 */
export function toToolSpecs(
  tools: readonly AgentTool[],
  turn: Omit<AgentToolContext, "signal" | "turnId" | "toolCallId"> & { ip: string },
  limits: ToolLimits,
  notice?: NoticeGate,
): ToolSpec[] {
  // The visitor's address is for the limiter only: a tool never reads it.
  const { ip, ...context } = turn;
  const { conversationId, clientId, botId } = context;
  let calls = 0;
  let rateLimitRecorded = false;
  const unanswered = new Set<string>();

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

  return tools.map((tool): ToolSpec => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    async execute(input, { abortSignal, turnId, toolCallId }) {
      const started = performance.now();
      const recorded = recordedInput(tool, input);
      const finish = (call: Pick<CallRecord, "status" | "resultCount" | "timeSavedMinutes"> & { code?: ToolCallCode }) =>
        store({ turnId, name: tool.name, input: recorded, durationMs: Math.round(performance.now() - started), ...call });
      /** A call that cannot go on: recorded as failed, and the model hears only that. */
      const abandon = async (code: ToolCallCode): Promise<never> => {
        await finish({ status: "error", code });
        throw new Error("tool_failed");
      };

      calls += 1;
      if (limits.maxToolCalls !== undefined && calls > limits.maxToolCalls) {
        // Only the first one over the limit leaves a row; a model that keeps asking would fill the log.
        if (calls === limits.maxToolCalls + 1) await finish({ status: "error", code: "call_limit" });
        throw new Error("call_limit");
      }

      if (unanswered.has(tool.name)) return abandon("not_retried");

      if (tool.limited !== undefined) {
        const { personalData } = tool.limited;
        let admission: Awaited<ReturnType<typeof admitToolCall>>;
        try {
          admission = await admitToolCall({ ip, clientId, botId, conversationId, personalData });
        } catch {
          return abandon("tool_failed");
        }
        if (!admission.ok) {
          // Only the first refusal of the turn leaves a row, like `call_limit`; marked before the await.
          const first = !rateLimitRecorded;
          rateLimitRecorded = true;
          if (first) await finish({ status: "error", code: "rate_limited" });
          return { output: RATE_LIMITED_OUTPUT };
        }

        if (personalData) {
          if (notice === undefined) return abandon("tool_failed");
          let claim: Awaited<ReturnType<NoticeGate["claim"]>>;
          try {
            claim = await notice.claim();
          } catch {
            return abandon("tool_failed");
          }
          if (!claim.before) {
            // Like the fallback of save_contact (AGT-D13): the notice goes out now, and nothing is sent until the visitor has read it.
            if (claim.appendText !== undefined) {
              await record({ level: "info", code: "agent.contact_notice_fallback", clientId, subjectType: "conversation", subjectId: conversationId }).catch(() => {});
            }
            await finish({ status: "error", code: "notice_required" });
            return { output: NOTICE_REQUIRED_OUTPUT, ...(claim.appendText === undefined ? {} : { appendText: claim.appendText }) };
          }
        }
      }

      const waitMs = timeoutOf(tool, limits.toolTimeoutMs);
      const timeout = waitMs === undefined ? undefined : AbortSignal.timeout(waitMs);
      const signal = timeout ? AbortSignal.any([abortSignal, timeout]) : abortSignal;
      let result: Awaited<ReturnType<AgentTool["run"]>>;
      let output: Record<string, unknown>;
      let ran = false;
      try {
        result = await untilAborted(() => {
          ran = true;
          return tool.run(input, { ...context, turnId, toolCallId, signal, ...(limits.toolTimeoutMs === undefined ? {} : { timeoutMs: limits.toolTimeoutMs }), ...(limits.mcpConcurrentCalls === undefined ? {} : { mcpConcurrentCalls: limits.mcpConcurrentCalls }) });
        }, signal);
        output = wrapOutput(tool.name, result.data);
      } catch (error) {
        // `cancelled`: the turn ended under a call that had started (the visitor left, the turn's time ran out, the server
        // stopped). The destination may have done it all the same, so it is not `tool_failed`; one that never started is.
        // The bot's tool timeout wins when both fired.
        const code = timeout?.aborted
          ? "timeout"
          : ran && abortSignal.aborted
            ? "cancelled"
            : error instanceof ToolFailure && SAFE_CODE.test(error.code)
              ? error.code
              : "tool_failed";
        if (tool.external === true && UNANSWERED.has(code)) unanswered.add(tool.name);
        return abandon(code);
      }
      const { resultCount, appendText, reportedError, timeSavedMinutes } = result;
      if (reportedError === true) await finish({ status: "error", code: "tool_reported_error" });
      else await finish({ status: "ok", resultCount: typeof resultCount === "number" && Number.isSafeInteger(resultCount) && resultCount >= 0 ? resultCount : undefined, timeSavedMinutes });
      return { output, ...(appendText === undefined ? {} : { appendText }) };
    },
  }));
}
