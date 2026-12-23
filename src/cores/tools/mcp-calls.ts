import { and, asc, eq, isNotNull } from "drizzle-orm";

import { record as recordAudit } from "@/platform/audit";
import { getDb, safeErrorCode } from "@/platform/db";
import { actorOf, assertAdmin, isUuid, NotFoundError, type Scope } from "@/platform/domain";
import { record as recordEvent } from "@/platform/events";

import { notSent, previewOf } from "./internal/call";
import { breaker } from "./internal/breaker";
import { mcpKey, type TestMcpToolResult, type ToolCallContext, type ToolCallResult, type ToolDefinition } from "./internal/contract";
import { NO_TIMEOUT_MS, TOOL_LIMITS, SLOW_CALL_MS } from "./internal/limits";
import { CALL_RESPONSE_BYTES, classifyMcpError, prepareTarget, readCallResult, withMcpClient, type McpTarget } from "./internal/mcp-client";
import { logServerIds, quietly, validContext } from "./internal/store";
import { loadServer, mcpSubject } from "./mcp-servers";
import { tolMcpServers } from "./schema";

/** What a call of an MCP tool ended in. `isError`: the server reported the failure of the tool itself. */
type McpOutcome = { ok: true; data: unknown; isError: boolean; durationMs: number } | { ok: false; code: string; durationMs: number };

/** The part of a server's row that settling a call needs; never its URL or headers. */
interface ServerRef {
  id: string;
  botId: string;
  clientId: string;
}

/**
 * A tool's input is a plain object of at most 16 KiB of JSON that fits the schema the admin approved, or it is not
 * sent at all (TOL-D18). That means: when the schema has `properties`, no top-level key outside them; when it has
 * `required`, every one of its keys. Types are not checked: the server validates.
 */
function validInput(input: unknown, schema: Record<string, unknown>): input is Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return false;
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) return false;
  try {
    const text = JSON.stringify(input);
    if (text === undefined || Buffer.byteLength(text) > TOOL_LIMITS.maxMcpInputBytes) return false;
  } catch {
    return false;
  }
  const { properties, required } = schema;
  if (typeof properties === "object" && properties !== null && !Array.isArray(properties)) {
    if (Object.keys(input).some((key) => !Object.hasOwn(properties, key))) return false;
  }
  if (Array.isArray(required) && required.some((key) => typeof key === "string" && !Object.hasOwn(input, key))) return false;
  return true;
}

/**
 * One call to a tool of a server: a client of its own, closed afterwards, and the endpoint's `timeoutMs` (the bot's limit for a
 * call for the model, the server's own for an admin's test) as the deadline of the whole call (the handshake and the call), together with the caller's signal (TOL-D16). A failure is a code
 * from `classifyMcpError`, never the message, the URL or the body.
 *
 * The SDK sends the same `tools/call` again when the server answers `input_required`: once one round was answered the
 * server has the input, so a later round that never leaves is `network`, not a code that says nothing was sent.
 */
async function invoke(target: McpTarget, remoteName: string, input: Record<string, unknown>, caller?: AbortSignal): Promise<McpOutcome> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const { timeoutMs } = target.endpoint;
  // No limit, no timer: `AbortSignal.any` keeps a timeout signal in memory until it fires, which here is weeks away.
  const deadline = timeoutMs < NO_TIMEOUT_MS ? AbortSignal.timeout(timeoutMs) : undefined;
  const signal = caller && deadline ? AbortSignal.any([caller, deadline]) : (caller ?? deadline);
  let delivered = false;
  const onCallAnswered = () => (delivered = true);
  try {
    return await withMcpClient(target, { maxResponseBytes: CALL_RESPONSE_BYTES, ...(signal && { signal }), onCallAnswered }, async (client) => {
      const result = await client.callTool({ name: remoteName, arguments: input, options: { ...(signal && { signal }), timeout: timeoutMs } });
      return { ok: true as const, ...readCallResult(result), durationMs: elapsed() };
    });
  } catch (error) {
    const code = classifyMcpError(error, signal);
    return { ok: false, code: delivered && notSent(code) ? "network" : code, durationMs: elapsed() };
  }
}

/**
 * The enabled tools of the bot's enabled servers whose switch is closed, as `agent` offers them. Never contacts a
 * server, and reads only what it offers: never a URL or a header.
 */
export async function mcpToolset(botId: string): Promise<ToolDefinition[]> {
  const servers = await getDb()
    .select({ id: tolMcpServers.id, tools: tolMcpServers.tools })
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
            personalData: tool.personalData,
            recordFields: tool.recordFields,
          }),
        ),
    );
}

/** What a real call leaves behind: the switch, the server's last error and the events. Never throws. */
async function settle(server: ServerRef, outcome: McpOutcome): Promise<void> {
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
  if (!key.startsWith("mcp:")) return undefined;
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
  timeoutMs: number,
  maxConcurrent?: number,
): Promise<ToolCallResult> {
  const parsed = parseKey(key);
  if (!parsed || !isUuid(botId)) return notFound;
  if (!validContext(context)) return { ok: false, code: "invalid_input" };
  // The bot is part of the lookup, and enabled is read now: a key of another bot's server, or one switched off since toolset, does not exist.
  // The URL and the headers are not read until a call is going to be made.
  const [server] = await getDb()
    .select({
      id: tolMcpServers.id,
      botId: tolMcpServers.botId,
      clientId: tolMcpServers.clientId,
      url: tolMcpServers.url,
      tools: tolMcpServers.tools,
    })
    .from(tolMcpServers)
    .where(and(eq(tolMcpServers.id, parsed.serverId), eq(tolMcpServers.botId, botId), eq(tolMcpServers.enabled, true)));
  const entry = server?.tools.find((tool) => tool.remoteName === parsed.remoteName && tool.enabled && tool.supported);
  if (!server || !entry) return notFound;
  if (signal?.aborted) return { ok: false, code: "aborted" };
  if (!validInput(input, entry.inputSchema)) return { ok: false, code: "invalid_input" };
  if (breaker.isOpen(server.id) || !breaker.acquire(server.id, maxConcurrent)) return { ok: false, code: "unavailable" };
  let outcome: McpOutcome;
  try {
    // The headers are read for this one call, of this server as it was approved: if it was switched off or sent elsewhere
    // between the two reads, what was approved is not what would be called.
    const [secret] = await getDb()
      .select({ url: tolMcpServers.url, headers: tolMcpServers.headers })
      .from(tolMcpServers)
      .where(and(eq(tolMcpServers.id, server.id), eq(tolMcpServers.enabled, true)));
    if (!secret || secret.url !== server.url) return notFound;
    // Our own failures (the database) throw here and answer `internal`: they are not the server's.
    const prepared = await prepareTarget({ id: server.id, botId: server.botId, timeoutMs, ...secret });
    outcome = prepared.ok ? await invoke(prepared.target, entry.remoteName, input, signal) : { ok: false, code: prepared.code, durationMs: 0 };
  } finally {
    breaker.release(server.id);
  }
  // A call the caller cut short says nothing about the server.
  if (!outcome.ok && outcome.code === "aborted") return { ok: false, code: "aborted" };
  await settle(server, outcome);
  if (!outcome.ok) return { ok: false, code: outcome.code };
  return outcome.isError ? { ok: true, data: outcome.data, isError: true } : { ok: true, data: outcome.data };
}

/**
 * Calls a tool of the server for real, even if the tool or the server is off, with the input the admin typed (a
 * plain object of at most 16 KiB of JSON that fits the tool's schema, else `invalid_input` and nothing is sent). The
 * call has the server's `timeoutMs` as its deadline. The answer is whether it went through, the code if not, whether the
 * server reported a failure of the tool (`isError`), the duration and the first 4 KB of the result as text. It touches
 * neither the last error, nor the switch, nor events; a test that sent something is audited
 * (`tools.test_mcp_tool`), and a failure of the audit never hides the result. An unknown tool is NotFoundError.
 * Admin only.
 */
export async function testMcpTool(scope: Scope, serverId: string, remoteName: string, input: unknown): Promise<TestMcpToolResult> {
  assertAdmin(scope);
  const server = await loadServer(scope, serverId);
  const entry = server.tools.find((tool) => tool.remoteName === remoteName);
  if (!entry) throw new NotFoundError();
  if (!validInput(input, entry.inputSchema)) return { ok: false, code: "invalid_input", durationMs: 0 };
  const ids = logServerIds(server.id, server.botId);
  let outcome: McpOutcome;
  try {
    const prepared = await prepareTarget(server);
    outcome = prepared.ok ? await invoke(prepared.target, entry.remoteName, input) : { ok: false, code: prepared.code, durationMs: 0 };
  } catch (error) {
    // Ours, not the server's: nothing was sent.
    console.error(`Could not prepare a test of an MCP tool (${ids}): ${safeErrorCode(error)}`);
    return { ok: false, code: "internal", durationMs: 0 };
  }
  if (outcome.ok || !notSent(outcome.code)) {
    await quietly(() => recordAudit(actorOf(scope), mcpSubject(server.id, server.clientId), { action: "tools.test_mcp_tool", fields: [] }), "audit a test of an MCP tool", ids);
  }
  if (!outcome.ok) return { ok: false, code: outcome.code, durationMs: outcome.durationMs };
  let text: string;
  try {
    text = typeof outcome.data === "string" ? outcome.data : JSON.stringify(outcome.data);
  } catch {
    // A result nested beyond what JSON.stringify can walk is not a result this process can show.
    return { ok: false, code: "mcp_protocol", durationMs: outcome.durationMs };
  }
  return { ok: true, ...(outcome.isError && { isError: true as const }), durationMs: outcome.durationMs, preview: previewOf(new TextEncoder().encode(text)) };
}