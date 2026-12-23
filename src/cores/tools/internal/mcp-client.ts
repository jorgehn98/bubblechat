import { createMCPClient, MCPClientError, type CallToolResult, type MCPClient } from "@ai-sdk/mcp";

import { internalHosts } from "@/cores/instance";
import { DecryptError } from "@/platform/crypto";
import { OutboundError, outboundFetch, revealHeaders, type HeaderAad, type StoredHeader } from "@/platform/outbound";

/** The AAD of a header secret of an MCP server: its row and the lowercased name (TOL-D6). */
export const mcpHeaderAad =
  (serverId: string): HeaderAad =>
  (name) =>
    `tol_mcp_servers:${serverId}:header:${name.toLowerCase()}`;

/** What reaches the server: its row, never logged and never put in an event. */
export interface McpEndpoint {
  id: string;
  botId: string;
  url: string;
  headers: readonly StoredHeader[];
  timeoutMs: number;
}

/** Bytes a response may have: a listing page and a call's result (TOL-D16). */
export const LIST_RESPONSE_BYTES = 256 * 1024;
export const CALL_RESPONSE_BYTES = 64 * 1024;

/** The longest a client waits for `close`, and the longest its DELETE may take, before answering anyway. */
const CLOSE_GRACE_MS = 2000;

// The 2026-07-28 era has no session and no long-lived GET: starting there is what keeps the SDK from opening an SSE stream.
const INITIAL_PROTOCOL_VERSION = "2026-07-28";

/** The error and every `cause` below it, outermost first. */
function chain(error: unknown): unknown[] {
  const links: unknown[] = [];
  for (let link = error; link !== undefined && link !== null && links.length < 10; link = (link as { cause?: unknown }).cause) links.push(link);
  return links;
}

/** An abort that is a deadline (`AbortSignal.timeout`, ours or the caller's) and not somebody cancelling. */
export const isTimeoutReason = (reason: unknown) => (reason as { name?: unknown } | null | undefined)?.name === "TimeoutError";

/**
 * The code of a failure of the MCP client (TOL-D17). Decided by type, in this order, and never put a message, URL or
 * body anywhere; the one branch that reads a message is the SDK's own request timeout, which has no type or code.
 *
 * `signal` is the one the whole operation ran under: the caller's and our own deadline combined, which keeps the reason of
 * whichever aborted first.
 *
 * 1. That signal aborted for a reason that is not a deadline (the turn was cancelled): `aborted`. A deadline, ours or the
 *    caller's (the agent's per-tool timeout), is a `timeout`, which counts against the server.
 * 2. An `OutboundError` in the cause chain: its code, except that an `aborted` one is a `timeout` when the abort was a
 *    deadline (a request cut by a deadline reaches us as `aborted` as often as it does as the signal's reason).
 * 3. A `DecryptError`: `secret_unreadable`.
 * 4. A `TimeoutError` in the chain (a deadline of ours or the caller's), or the caller's deadline: `timeout`.
 * 5. An `MCPClientError` with a numeric `code` (the server's JSON-RPC error, with or without an HTTP status): `mcp_error`;
 *    with only a `statusCode`: `http_<n>`; with neither and "timed out after" in its message (the SDK's own timeout,
 *    which carries no code): `timeout`.
 * 6. Anything else: `mcp_protocol`.
 */
export function classifyMcpError(error: unknown, signal?: AbortSignal): string {
  if (signal?.aborted && !isTimeoutReason(signal.reason)) return "aborted";
  const links = chain(error);
  const outbound = links.find((link): link is OutboundError => link instanceof OutboundError);
  if (outbound) return outbound.code === "aborted" && (signal?.aborted || links.some((link) => isTimeoutReason(link))) ? "timeout" : outbound.code;
  if (links.some((link) => link instanceof DecryptError)) return "secret_unreadable";
  if (signal?.aborted || links.some((link) => isTimeoutReason(link))) return "timeout";
  const sdk = links.find((link): link is MCPClientError => MCPClientError.isInstance(link));
  if (sdk) {
    if (typeof sdk.code === "number") return "mcp_error";
    if (typeof sdk.statusCode === "number") return `http_${sdk.statusCode}`;
    if (/timed out after/.test(sdk.message)) return "timeout";
  }
  return "mcp_protocol";
}

/** What a client needs that comes from our own infrastructure: the instance's internal hosts and the headers, decrypted. */
export interface McpTarget {
  endpoint: McpEndpoint;
  headers: Record<string, string>;
  hosts: readonly string[];
}

/**
 * Resolves the internal hosts and decrypts the headers, before any network. A header that cannot be read is the
 * server's configuration (`secret_unreadable`); anything else thrown here (the database, say) is ours, not the
 * server's, and propagates: it must never be recorded as the server's error.
 */
export async function prepareTarget(endpoint: McpEndpoint): Promise<{ ok: true; target: McpTarget } | { ok: false; code: "secret_unreadable" }> {
  const hosts = await internalHosts();
  try {
    return { ok: true, target: { endpoint, headers: revealHeaders(endpoint.headers, mcpHeaderAad(endpoint.id)), hosts } };
  } catch (error) {
    if (error instanceof DecryptError) return { ok: false, code: "secret_unreadable" };
    throw error;
  }
}

/** The JSON-RPC message of a POST: a request has a method and an id, a notification no id, and our answer to a request of the server no method. */
const sentMessage = (body: unknown): { id?: unknown; method?: unknown } => (typeof body === "string" ? (JSON.parse(body) as object) : {});

/** Whether a JSON body, one message or several, holds the response to the request `id`, which the SDK compares as a number. */
function answers(data: unknown, id: unknown): boolean {
  return (Array.isArray(data) ? data : [data]).some(
    (message: unknown) => typeof message === "object" && message !== null && ("result" in message || "error" in message) && "id" in message && message.id !== null && Number(message.id) === Number(id),
  );
}

const UNANSWERED = "The server's answer holds no response to the request";

/**
 * Refuses a 2xx that holds no response to the request it answers: a 202, or JSON without a message of that id. Nothing
 * else is coming (there is no stream from the server), and the SDK would wait for it until the deadline, which a call
 * without a limit does not have. A stream of events that ends without it, the SDK already refuses.
 */
async function refuseUnanswered(response: Response, id: unknown): Promise<void> {
  if (response.status === 202) throw new MCPClientError({ message: UNANSWERED });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return;
  let data: unknown;
  try {
    data = await response.clone().json();
  } catch {
    // Not JSON: the SDK refuses it.
    return;
  }
  if (!answers(data, id)) throw new MCPClientError({ message: UNANSWERED });
}

/**
 * The fetch of the client: `outboundFetch`, with the DELETE that ends a legacy session bound by the close grace.
 * `onCallAnswered` hears that the server answered a `tools/call`.
 */
function clientFetch(target: McpTarget, maxResponseBytes: number, onCallAnswered?: () => void): typeof globalThis.fetch {
  const inner = outboundFetch({ internalHosts: target.hosts, timeoutMs: target.endpoint.timeoutMs, maxResponseBytes });
  return async (input, init) => {
    if ((init?.method ?? "GET").toUpperCase() !== "DELETE") {
      const response = await inner(input, init);
      const { id, method } = sentMessage(init?.body);
      if (method === "tools/call") onCallAnswered?.();
      if (method !== undefined && id !== undefined) await refuseUnanswered(response, id);
      return response;
    }
    const grace = AbortSignal.timeout(CLOSE_GRACE_MS);
    return inner(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, grace]) : grace });
  };
}

/**
 * Runs `use` with a client of the server, closed afterwards (TOL-D16). Every request goes through `outboundFetch`
 * (the SSRF checks, the deadline of `timeoutMs` per request and `maxResponseBytes`); no `authProvider`, no client
 * capabilities, no retries. The SDK has no deadline of its own, so the connection and each request get
 * `timeoutMs` as the SDK's, and `signal` (the caller's, with its overall deadline) cuts everything short. A transport
 * error the SDK would swallow is logged as ids and a code, once per client. Rejects with whatever the SDK or `outbound`
 * threw: classify it with `classifyMcpError`.
 */
export async function withMcpClient<T>(
  target: McpTarget,
  options: { maxResponseBytes: number; signal?: AbortSignal; onCallAnswered?: () => void },
  use: (client: MCPClient) => Promise<T>,
): Promise<T> {
  const { signal, maxResponseBytes, onCallAnswered } = options;
  const { endpoint } = target;
  let logged = false;
  const client = await createMCPClient({
    transport: {
      type: "http",
      url: endpoint.url,
      headers: target.headers,
      redirect: "error",
      initialProtocolVersion: INITIAL_PROTOCOL_VERSION,
      fetch: clientFetch(target, maxResponseBytes, onCallAnswered),
    },
    initializationOptions: { ...(signal && { signal }), timeout: endpoint.timeoutMs },
    maxRetries: 0,
    // Without this the SDK drops transport errors; with it, one line with ids and a code (a server can raise one per tool).
    onUncaughtError: (error) => {
      if (logged) return;
      logged = true;
      console.error(`MCP transport error (server=${endpoint.id} bot=${endpoint.botId}): ${classifyMcpError(error)}`);
    },
  });
  try {
    return await use(client);
  } finally {
    // The DELETE of a legacy session must not hold the answer: wait for it a little, then let it finish by itself.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      client.close().catch(() => {}),
      new Promise<void>((resolve) => (timer = setTimeout(resolve, Math.min(CLOSE_GRACE_MS, endpoint.timeoutMs)))),
    ]);
    clearTimeout(timer);
  }
}

/** The text of a result's `text` contents joined with a newline, and a note for what was left out. */
function textOf(content: readonly { type: string; text?: unknown }[]): string {
  const texts = content.flatMap((item) => (item.type === "text" && typeof item.text === "string" ? [item.text] : []));
  const omitted = content.length - texts.length;
  if (omitted > 0) texts.push(`[${omitted} non-text item${omitted === 1 ? "" : "s"} omitted]`);
  return texts.join("\n");
}

/**
 * What a call gives the model: `structuredContent` if the server sent it, else the texts joined. `isError` is
 * the server's own flag (it explains an input mistake that way). The images and resources are never passed on.
 */
export function readCallResult(result: CallToolResult): { data: unknown; isError: boolean } {
  if (!("content" in result)) return { data: (result as { toolResult?: unknown }).toolResult ?? null, isError: false };
  const isError = result.isError === true;
  if (result.structuredContent !== undefined) return { data: result.structuredContent, isError };
  return { data: textOf(Array.isArray(result.content) ? result.content : []), isError };
}