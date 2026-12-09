import { OutboundError } from "./errors";
import { request } from "./request";

export interface OutboundFetchOptions {
  /** The instance's internal hosts, as in `request`. */
  internalHosts: readonly string[];
  /** One deadline per call, as in `request`. */
  timeoutMs: number;
  /** Per call: the caller builds one fetch per operation, with the cap that operation needs. At least 1. */
  maxResponseBytes: number;
}

// Statuses whose Response must have a null body: the constructor throws otherwise.
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

function toBody(body: unknown): string | Uint8Array | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body === "string" || body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  // Streams, FormData, Blob and URLSearchParams would need a second reading path.
  throw new OutboundError("invalid_request");
}

function toHeaders(headers: HeadersInit | undefined): Record<string, string> | undefined {
  if (headers === undefined) return undefined;
  try {
    // Headers accepts every HeadersInit form, lowercases the names and joins repeats.
    return Object.fromEntries(new Headers(headers));
  } catch {
    throw new OutboundError("invalid_request");
  }
}

/**
 * A `fetch` for clients that only accept one (the MCP client of the AI SDK),
 * built on `request` and never on the global fetch, so every call keeps the
 * SSRF protection, the deadline and the cap of `request`.
 *
 * - The response body is read in memory first, up to `maxResponseBytes` and inside
 *   the deadline, and then handed over as a real `Response` with the response
 *   headers. Nothing streams: a `text/event-stream` response that never ends fails
 *   with `timeout`.
 * - `GET` resolves a synthetic 405 without touching the network. The MCP client
 *   opens a long-lived SSE stream with GET on legacy servers, which would hang
 *   until the deadline here, and the protocol lets a server answer 405 to it.
 * - A 3xx rejects with `redirect_refused` whatever `init.redirect` says.
 * - The input is a string or a URL (a `Request` is refused) and the body only
 *   text or bytes; anything else rejects with `invalid_request`.
 * - Failures reject with the `OutboundError` of `request` (a status or header the
 *   Response constructor refuses is `network`), except an abort, which rejects with
 *   `init.signal.reason` as fetch does.
 */
export function outboundFetch(options: OutboundFetchOptions): typeof globalThis.fetch {
  const { internalHosts, timeoutMs, maxResponseBytes } = options;
  if (!Number.isInteger(maxResponseBytes) || maxResponseBytes < 1) {
    throw new TypeError("maxResponseBytes must be an integer of at least 1");
  }
  return async (input, init) => {
    if (typeof input !== "string" && !(input instanceof URL)) throw new OutboundError("invalid_request");
    // Upper-cased, as fetch does for the standard methods.
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET") return new Response(null, { status: 405 });
    const signal = init?.signal ?? undefined;
    const call = {
      url: typeof input === "string" ? input : input.href,
      method,
      headers: toHeaders(init?.headers),
      body: toBody(init?.body),
      timeoutMs,
      maxResponseBytes,
      internalHosts,
      signal,
      // The Response it returns carries them: the MCP client reads `content-type` and `mcp-session-id`.
      collectHeaders: true,
    };
    let response;
    try {
      response = await request(call);
    } catch (error) {
      if (error instanceof OutboundError && error.code === "aborted" && signal) throw signal.reason;
      throw error;
    }
    try {
      // request builds the bytes with Buffer.concat, so they never sit on a SharedArrayBuffer.
      const body = NULL_BODY_STATUSES.has(response.status) ? null : ((response.body as Uint8Array<ArrayBuffer> | undefined) ?? null);
      return new Response(body, {
        status: response.status,
        headers: response.headers ?? {},
      });
    } catch {
      // The Response constructor refuses a status outside 200-599 or a header it cannot hold.
      throw new OutboundError("network");
    }
  };
}
