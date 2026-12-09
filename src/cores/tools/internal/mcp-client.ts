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

/** The longest a client waits for `close` (the DELETE that ends a legacy session) before answering anyway. */
const CLOSE_GRACE_MS = 2000;

// The 2026-07-28 era has no session and no long-lived GET: starting there is what keeps the SDK from opening an SSE stream.
const INITIAL_PROTOCOL_VERSION = "2026-07-28";

/** The error and every `cause` below it, outermost first. */
function chain(error: unknown): unknown[] {
  const links: unknown[] = [];
  for (let link = error; link !== undefined && link !== null && links.length < 10; link = (link as { cause?: unknown }).cause) links.push(link);
  return links;
}

/**
 * The code of a failure of the MCP client, from its type and never from its message, URL or body (TOL-D17).
 * The SDK rejects the `OutboundError` itself on some paths and wraps it as a `cause` on others; its own
 * timeout and its abort are `MCPClientError`s. `signal` is the caller's: if it aborted, that is the reason.
 */
export function classifyMcpError(error: unknown, signal?: AbortSignal): string {
  const links = chain(error);
  const outbound = links.find((link): link is OutboundError => link instanceof OutboundError);
  if (signal?.aborted) return "aborted";
  if (outbound) return outbound.code;
  if (links.some((link) => link instanceof DecryptError)) return "secret_unreadable";
  if (links.some((link) => (link as { name?: unknown }).name === "TimeoutError")) return "timeout";
  const sdk = links.find((link): link is MCPClientError => MCPClientError.isInstance(link));
  if (sdk) {
    // A JSON-RPC error answered by the server (with or without an HTTP error status) is the server's own.
    if (typeof sdk.code === "number") return "mcp_error";
    if (typeof sdk.statusCode === "number") return `http_${sdk.statusCode}`;
    if (/timed out after/.test(sdk.message)) return "timeout";
  }
  return "mcp_protocol";
}

/**
 * Runs `use` with a client of the server, closed afterwards (TOL-D16). Every request goes through `outboundFetch`
 * (the SSRF checks, the deadline of `timeoutMs` per request and `maxResponseBytes`); no `authProvider`, no client
 * capabilities, no retries. The SDK has no deadline of its own, so the connection and each request get
 * `timeoutMs` as the SDK's and `signal` cuts them short. A transport error the SDK would swallow is logged as
 * ids and a code. Rejects with whatever the SDK or `outbound` threw: classify it with `classifyMcpError`.
 */
export async function withMcpClient<T>(
  endpoint: McpEndpoint,
  options: { maxResponseBytes: number; signal?: AbortSignal },
  use: (client: MCPClient) => Promise<T>,
): Promise<T> {
  const { signal, maxResponseBytes } = options;
  const headers = revealHeaders(endpoint.headers, mcpHeaderAad(endpoint.id));
  const hosts = await internalHosts();
  const client = await createMCPClient({
    transport: {
      type: "http",
      url: endpoint.url,
      headers,
      redirect: "error",
      initialProtocolVersion: INITIAL_PROTOCOL_VERSION,
      fetch: outboundFetch({ internalHosts: hosts, timeoutMs: endpoint.timeoutMs, maxResponseBytes }),
    },
    initializationOptions: { ...(signal && { signal }), timeout: endpoint.timeoutMs },
    maxRetries: 0,
    // Without this the SDK drops transport errors; with it, only ids and a code are written.
    onUncaughtError: (error) => console.error(`MCP transport error (server=${endpoint.id} bot=${endpoint.botId}): ${classifyMcpError(error)}`),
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