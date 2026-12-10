import { createMcpHandler, hostHeaderValidationResponse, originValidationResponse } from "@modelcontextprotocol/server";

import { validMcpToken, type McpAccess } from "@/cores/access";
import { getEnv } from "@/platform/config/env";
import { safeErrorCode } from "@/platform/db";

import { bearerToken } from "../widget/_lib/request";
import { takeRequest } from "./_rate-limit";
import { createServer } from "./_server";

// The admin's read-only MCP endpoint (docs/guides/mcp.md). Stateless: no session, no cookie, one server per
// request. No CORS and no client IP anywhere; the credential is the token.

const MAX_BODY_BYTES = 64 * 1024;

const handler = createMcpHandler((context) => createServer(context.authInfo?.extra?.access as McpAccess), {
  legacy: "stateless",
  responseMode: "json",
  maxRequestBodySize: MAX_BODY_BYTES,
  // No change notifications exist, so no long-lived `subscriptions/listen` stream either.
  maxSubscriptions: 0,
  // The SDK logs to the console by default, and its errors may quote the request: only a code gets out.
  logger: {},
  onerror: (error) => console.error(`MCP protocol error: ${safeErrorCode(error)}`),
});

const refusal = (status: number, error: string, headers: Record<string, string> = {}) => Response.json({ error }, { status, headers });

function noStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

/** The whole body, or null once it passes the limit: the rest is never buffered. */
async function readBody(request: Request): Promise<Buffer<ArrayBuffer> | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the stream.
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** A JSON-RPC batch would run many calls as one request of the limit; neither protocol version served has them. */
function isBatch(body: Buffer): boolean {
  try {
    return Array.isArray(JSON.parse(new TextDecoder().decode(body)));
  } catch {
    return false; // Not JSON: the SDK answers the parse error.
  }
}

/** The checks run in this order: Host and Origin (DNS rebinding), size, token, the token's rate. */
async function answer(request: Request): Promise<Response> {
  const { hostname } = new URL(getEnv().BUBBLECHAT_PUBLIC_URL);
  const foreign = hostHeaderValidationResponse(request, [hostname]) ?? originValidationResponse(request, [hostname]);
  if (foreign) return foreign;

  const body = await readBody(request);
  if (body === null) return refusal(413, "too_large");

  // One answer for a missing, malformed, unknown, revoked or expired token.
  const token = bearerToken(request);
  const access = token === null ? null : await validMcpToken(token);
  if (!access) return refusal(401, "unauthorized", { "WWW-Authenticate": "Bearer" });

  const retryAfterSeconds = takeRequest(access.tokenId);
  if (retryAfterSeconds !== null) return refusal(429, "rate_limited", { "Retry-After": String(retryAfterSeconds) });
  if (isBatch(body)) return refusal(400, "batch_not_supported");

  // The body was read here, so the SDK gets the same bytes in a new request, without the token it has no use for.
  const headers = new Headers(request.headers);
  headers.delete("authorization");
  headers.delete("content-length");
  const forwarded = new Request(request.url, { method: "POST", headers, body, signal: request.signal });
  return handler.fetch(forwarded, { authInfo: { token: "", clientId: access.tokenId, scopes: [], extra: { access } } });
}

export async function POST(request: Request): Promise<Response> {
  try {
    return noStore(await answer(request));
  } catch (error) {
    console.error(`MCP request failed: ${safeErrorCode(error)}`);
    return noStore(refusal(500, "internal"));
  }
}

const methodNotAllowed = () => noStore(refusal(405, "method_not_allowed", { Allow: "POST" }));

export { methodNotAllowed as DELETE, methodNotAllowed as GET, methodNotAllowed as HEAD, methodNotAllowed as OPTIONS, methodNotAllowed as PATCH, methodNotAllowed as PUT };
