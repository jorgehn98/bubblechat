import { and, eq, isNotNull } from "drizzle-orm";

import { record as recordAudit } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, isUuid, NotFoundError, type Scope } from "@/platform/domain";
import { record as recordEvent } from "@/platform/events";

import { notSent, previewOf } from "./internal/call";
import { breaker } from "./internal/breaker";
import { mcpKey, type TestMcpToolResult, type ToolCallContext, type ToolCallResult, type ToolDefinition } from "./internal/contract";
import { TOOL_LIMITS, SLOW_CALL_MS } from "./internal/limits";
import { CALL_RESPONSE_BYTES, classifyMcpError, readCallResult, withMcpClient } from "./internal/mcp-client";
import { logServerIds, quietly, validContext } from "./internal/store";
import { loadServer, mcpSubject, type McpServerRow } from "./mcp-servers";
import { tolMcpServers } from "./schema";
import { asc } from "drizzle-orm";

/** What a call of an MCP tool ended in. `isError`: the server reported the failure of the tool itself. */
type McpOutcome = { ok: true; data: unknown; isError: boolean; durationMs: number } | { ok: false; code: string; durationMs: number };

/** A tool's input is a plain object of at most 16 KiB of JSON, or it is not sent at all. */
function validInput(input: unknown): input is Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return false;
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) return false;
  try {
    const text = JSON.stringify(input);
    return text !== undefined && Buffer.byteLength(text) <= TOOL_LIMITS.maxMcpInputBytes;
  } catch {
    return false;
  }
}

/**
 * One call to a tool of a server: a client of its own, closed afterwards, with the caller's signal and the server's
 * `timeoutMs` (TOL-D16). A failure is a code from `classifyMcpError`, never the message, the URL or the body.
 */
async function invoke(server: McpServerRow, remoteName: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<McpOutcome> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  try {
    return await withMcpClient(server, { maxResponseBytes: CALL_RESPONSE_BYTES, ...(signal && { signal }) }, async (client) => {
      const result = await client.callTool({
        name: remoteName,
        arguments: input,
        options: { ...(signal && { signal }), timeout: server.timeoutMs },
      });
      return { ok: true as const, ...readCallResult(result), durationMs: elapsed() };
    });
  } catch (error) {
    return { ok: false, code: classifyMcpError(error, signal), durationMs: elapsed() };
  }
}

/** The enabled tools of the bot's enabled servers whose switch is closed, as `agent` offers them. Never contacts a server. */
export async function mcpToolset(botId: string): Promise<ToolDefinition[]> {
  const servers = await getDb()
    .select()
    .from(tolMcpServers)
    .where(and(eq(tolMcpServers.botId, botId), eq(tolMcpServers.enabled, true)))
    .orderBy(asc(tolMcpServers.createdAt), asc(tolMcpServers.id));
  return servers
    .filter((server) => !breaker.isOpen(server.id))
    .flatMap((server) =>
      server.tools
        .filter((tool) => tool.enabled && tool.supported)
        .map(
          (tool): ToolDefinition => ({
            key: mcpKey(server.id, tool.remoteName),
            kind: "mcp",
            name: tool.exposedName,
            description: tool.description,
            inputSchema: { jsonSchema: tool.inputSchema },
            timeoutMs: server.timeoutMs,
            personalData: tool.personalData,
            recordFields: tool.recordFields,
          }),
        ),
    );
}

/** What a real call leaves behind: the switch, the server's last error and the events. Never throws. */
async function settle(server: McpServerRow, outcome: McpOutcome): Promise<void> {
  const ids = logServerIds(server.id, server.botId);
  const base = { clientId: server.clientId, subjectType: "mcp_server", subjectId: server.id } as const;
  const failedEvent = (code: string) =>
    quietly(() => recordEvent({ ...base, level: "warn", code: "tools.call_failed", data: { botId: server.botId, code } }), "record tools.call_failed", ids);
  if (outcome.ok) {
    // The server answered, even if it said the tool failed: it is up.
    breaker.success(server.id);
    await quietly(
      () =>
        getDb()
          .update(tolMcpServers)
          .set({ lastErrorCode: null, lastErrorAt: null })
          .where(and(eq(tolMcpServers.id, server.id), isNotNull(tolMcpServers.lastErrorCode))),
      "clear the last error of an MCP server",
      ids,
    );
    if (outcome.isError) await failedEvent("tool_reported_error");
  } else {
    await quietly(
      () => getDb().update(tolMcpServers).set({ lastErrorCode: outcome.code, lastErrorAt: new Date() }).where(eq(tolMcpServers.id, server.id)),
      "set the last error of an MCP server",
      ids,
    );
    await failedEvent(outcome.code);
    if (breaker.failure(server.id, outcome.code)) {
      await quietly(() => recordEvent({ ...base, level: "warn", code: "tools.mcp_down", data: { botId: server.botId } }), "record tools.mcp_down", ids);
    }
  }
  if (outcome.durationMs > SLOW_CALL_MS) {
    await quietly(
      () => recordEvent({ ...base, level: "warn", code: "tools.call_slow", data: { botId: server.botId, durationMs: outcome.durationMs } }),
      "record tools.call_slow",
      ids,
    );
  }
}

const notFound = { ok: false, code: "not_found" } as const;

/** The server and the remote name in a key `mcp:<serverId>:<remoteName>`; undefined if it does not have that shape. */
function parseKey(key: string): { serverId: string; remoteName: string } | undefined {
  const serverId = key.slice(4, 40);
  if (!isUuid(serverId) || key[40] !== ":" || key.length === 41) return undefined;
  return { serverId, remoteName: key.slice(41) };
}

/** `callTool` for a key of an MCP tool (TOL-D18). The caller catches what this throws. */
export async function callMcpTool(
  botId: string,
  key: string,
  input: unknown,
  context: ToolCallContext,
  signal: AbortSignal | undefined,
): Promise<ToolCallResult> {
  const parsed = parseKey(key);
  if (!parsed || !isUuid(botId)) return notFound;
  if (!validContext(context)) return { ok: false, code: "invalid_input" };
  // The bot is part of the lookup, and enabled is read now: a key of another bot's server, or one switched off since toolset, does not exist.
  const [server] = await getDb()
    .select()
    .from(tolMcpServers)
    .where(and(eq(tolMcpServers.id, parsed.serverId), eq(tolMcpServers.botId, botId), eq(tolMcpServers.enabled, true)));
  const entry = server?.tools.find((tool) => tool.remoteName === parsed.remoteName && tool.enabled && tool.supported);
  if (!server || !entry) return notFound;
  if (signal?.aborted) return { ok: false, code: "aborted" };
  if (!validInput(input)) return { ok: false, code: "invalid_input" };
  if (breaker.isOpen(server.id)) return { ok: false, code: "unavailable" };
  const outcome = await invoke(server, entry.remoteName, input, signal);
  // A call the caller cut short says nothing about the server.
  if (!outcome.ok && outcome.code === "aborted") return { ok: false, code: "aborted" };
  await settle(server, outcome);
  if (!outcome.ok) return { ok: false, code: outcome.code };
  return outcome.isError ? { ok: true, data: outcome.data, isError: true } : { ok: true, data: outcome.data };
}

/**
 * Calls a tool of the server for real, even if the tool or the server is off, with the input the admin typed (a
 * plain object of at most 16 KiB of JSON, else `invalid_input` and nothing is sent). The answer is whether it went
 * through, the code if not, whether the server reported a failure of the tool (`isError`), the duration and the
 * first 4 KB of the result as text. It touches neither the last error, nor the switch, nor events; a test that sent
 * something is audited (`tools.test_mcp_tool`). An unknown tool is NotFoundError. Admin only.
 */
export async function testMcpTool(scope: Scope, serverId: string, remoteName: string, input: unknown): Promise<TestMcpToolResult> {
  assertAdmin(scope);
  const server = await loadServer(scope, serverId);
  const entry = server.tools.find((tool) => tool.remoteName === remoteName);
  if (!entry) throw new NotFoundError();
  if (!validInput(input)) return { ok: false, code: "invalid_input", durationMs: 0 };
  const outcome = await invoke(server, entry.remoteName, input);
  if (outcome.ok || !notSent(outcome.code)) await recordAudit(actorOf(scope), mcpSubject(server.id, server.clientId), { action: "tools.test_mcp_tool", fields: [] });
  if (!outcome.ok) return { ok: false, code: outcome.code, durationMs: outcome.durationMs };
  const text = typeof outcome.data === "string" ? outcome.data : JSON.stringify(outcome.data);
  return { ok: true, ...(outcome.isError && { isError: true as const }), durationMs: outcome.durationMs, preview: previewOf(new TextEncoder().encode(text)) };
}