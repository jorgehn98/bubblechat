import { randomUUID } from "node:crypto";

import { and, asc, eq, isNotNull } from "drizzle-orm";

import { internalHosts } from "@/cores/instance";
import { getDb, safeErrorCode } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { record as recordEvent } from "@/platform/events";
import { reportedMinutes } from "@/platform/outbound";

import { dataOf, sendWebhook, type WebhookOutcome } from "./internal/call";
import { httpKey, type ToolCallContext, type ToolCallResult, type ToolDefinition } from "./internal/contract";
import { inputToZod } from "./internal/input-schema";
import { NO_TIMEOUT_MS, SLOW_CALL_MS } from "./internal/limits";
import { contextValues, logIds, logServerIds, quietly, validContext } from "./internal/store";
import { callMcpTool, mcpToolset } from "./mcp-calls";
import { tolHttpTools } from "./schema";

export interface CallToolInput {
  botId: string;
  /** As `toolset` gave it. */
  key: string;
  input: unknown;
  context: ToolCallContext;
  /** `http:<toolId>` or `mcp:<serverId>:<remoteName>`. Checked before anything leaves and passed on to the request, which it cuts short (TOL-D8). */
  signal?: AbortSignal;
  /** How long the call may take, in ms: the bot's limit (BOT-D12). Absent, the call is not cut short, whatever the tool's own `timeoutMs` (that one is for the admin's tests and refreshes). */
  timeoutMs?: number;
  /** Most calls at once to the MCP server of the key, from every visitor: the bot's limit (BOT-D12); one over it is `unavailable`. Absent, no limit (TOL-D19). */
  mcpConcurrentCalls?: number;
}

const notFound = { ok: false, code: "not_found" } as const;

/**
 * The bot's enabled tools as `agent` offers them to the model: the key, the name and description, the schema
 * (the Zod that validates a webhook's input, or the MCP server's JSON Schema as it is) and the limits of the call.
 * Webhooks first, then the MCP tools of each enabled server, except those of a server whose switch is open. It
 * reads the cache and never contacts a server. Never a URL, a header or a secret. Read by bot id, with no scope:
 * `agent` calls it for the visitor's turn. A malformed id has none.
 */
export async function toolset(botId: string): Promise<ToolDefinition[]> {
  if (!isUuid(botId)) return [];
  const rows = await getDb()
    .select()
    .from(tolHttpTools)
    .where(and(eq(tolHttpTools.botId, botId), eq(tolHttpTools.enabled, true)))
    .orderBy(asc(tolHttpTools.createdAt), asc(tolHttpTools.id));
  const webhooks = rows.flatMap((row): ToolDefinition[] => {
    try {
      return [
        {
          key: httpKey(row.id),
          kind: "http",
          name: row.name,
          description: row.description,
          inputSchema: { zod: inputToZod(row.inputSchema) },
          personalData: row.personalData,
          recordFields: row.recordFields,
        },
      ];
    } catch (error) {
      // A row written around the commands, with a schema that cannot be converted: the bot's other tools still go.
      console.error(`Tool skipped, its schema cannot be read (${logIds(row.id, botId)}): ${safeErrorCode(error)}`);
      return [];
    }
  });
  return [...webhooks, ...(await mcpToolset(botId))];
}

/** What a call leaves behind: the tool's last error (set on a failure, cleared by the next success) and its events. Never throws. */
async function settle(tool: typeof tolHttpTools.$inferSelect, outcome: WebhookOutcome): Promise<void> {
  const ids = logIds(tool.id, tool.botId);
  const base = { clientId: tool.clientId, subjectType: "tool", subjectId: tool.id } as const;
  if (outcome.ok) {
    // Only a tool that has an error to clear is written.
    await quietly(
      () =>
        getDb()
          .update(tolHttpTools)
          .set({ lastErrorCode: null, lastErrorAt: null })
          .where(and(eq(tolHttpTools.id, tool.id), isNotNull(tolHttpTools.lastErrorCode))),
      "clear the last error of a tool",
      ids,
    );
  } else {
    await quietly(
      () => getDb().update(tolHttpTools).set({ lastErrorCode: outcome.code, lastErrorAt: new Date() }).where(eq(tolHttpTools.id, tool.id)),
      "set the last error of a tool",
      ids,
    );
    await quietly(
      () => recordEvent({ ...base, level: "warn", code: "tools.call_failed", data: { botId: tool.botId, code: outcome.code } }),
      "record tools.call_failed",
      ids,
    );
  }
  if (outcome.durationMs > SLOW_CALL_MS) {
    await quietly(
      () => recordEvent({ ...base, level: "warn", code: "tools.call_slow", data: { botId: tool.botId, durationMs: outcome.durationMs } }),
      "record tools.call_slow",
      ids,
    );
  }
}

async function run({ botId, key, input, context, signal, timeoutMs, mcpConcurrentCalls }: CallToolInput): Promise<ToolCallResult> {
  if (key.startsWith("mcp:")) return callMcpTool(botId, key, input, context, signal, timeoutMs ?? NO_TIMEOUT_MS, mcpConcurrentCalls);
  const toolId = key.startsWith("http:") ? key.slice("http:".length) : "";
  if (!isUuid(toolId) || !isUuid(botId)) return notFound;
  // Its values go into a header, a body and a query: only short printable text is let through.
  if (!validContext(context)) return { ok: false, code: "invalid_input" };
  // The bot is part of the lookup: a key of another bot's tool is a tool that does not exist. Enabled is read now, not at toolset time.
  const [tool] = await getDb()
    .select()
    .from(tolHttpTools)
    .where(and(eq(tolHttpTools.id, toolId), eq(tolHttpTools.botId, botId), eq(tolHttpTools.enabled, true)));
  if (!tool) return notFound;
  if (signal?.aborted) return { ok: false, code: "aborted" };
  const parsed = inputToZod(tool.inputSchema).safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  const values = { ...parsed.data, ...contextValues(tool.contextFields, botId, context) };
  // The key is of this call, which is sent once: the provider's call id may repeat between the steps of a turn.
  const outcome = await sendWebhook({ ...tool, timeoutMs: timeoutMs ?? NO_TIMEOUT_MS }, values, `${context.turnId}:${randomUUID()}`, context.test === true, await internalHosts(), signal);
  // A call the caller cut short says nothing about the tool: no last error, no event.
  if (!outcome.ok && outcome.code === "aborted") return { ok: false, code: "aborted" };
  await settle(tool, outcome);
  if (!outcome.ok) return { ok: false, code: outcome.code };
  const minutes = reportedMinutes(outcome.timeSaved);
  return { ok: true, data: dataOf(outcome.body), ...(minutes !== null && { timeSavedMinutes: minutes }) };
}

/**
 * Runs a webhook tool for the model. It checks, now, that the key is an enabled tool of this very bot, and
 * validates the input against the saved schema (a webhook's) or checks it is a plain object of at most 16 KiB (an
 * MCP tool's: the server validates it). It never throws: any failure is `{ ok: false, code }`, where the code is
 * `not_found`, `aborted`, `invalid_input` (the input or the context do not fit), `http_<n>` (the body is dropped),
 * an outbound code (`timeout`, `network`, `blocked_address`, `response_too_large`, `redirect_refused`…),
 * `secret_unreadable`, `unavailable` (an MCP server whose switch is open), `mcp_error`, `mcp_protocol` or `internal`.
 * A 2xx answers the JSON that parses, or else the text; an MCP tool answers its `structuredContent` or its texts, with
 * `isError: true` when the server says the tool failed. A webhook's 2xx that reports valid minutes adds
 * `timeSavedMinutes` (TOL-D24), which is for the log and never for the model. Neither the URL, the headers, the input nor the response
 * reach an event, the audit log or the logs.
 */
export async function callTool(input: CallToolInput): Promise<ToolCallResult> {
  try {
    return await run(input);
  } catch (error) {
    const key = typeof input.key === "string" ? input.key : "";
    const ids = key.startsWith("mcp:") ? logServerIds(key.slice(4, 40), input.botId) : logIds(key.startsWith("http:") ? key.slice("http:".length) : "", input.botId);
    console.error(`Tool call failed (${ids}): ${safeErrorCode(error)}`);
    return { ok: false, code: "internal" };
  }
}
