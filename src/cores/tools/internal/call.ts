import { DecryptError } from "@/platform/crypto";
import { OutboundError, request, revealHeaders, TIME_SAVED_HEADER, timeSavedOf, type HeaderAad, type StoredHeader, type TimeSaved } from "@/platform/outbound";

import type { HttpMethod } from "./contract";
import { TOOL_LIMITS } from "./limits";

/** The AAD of a header secret: the tool's row and the lowercased name (TOL-D6). */
export const headerAad =
  (toolId: string): HeaderAad =>
  (name) =>
    `tol_http_tools:${toolId}:header:${name.toLowerCase()}`;

// The headers a call sets itself. `upsertHttpTool` refuses them, and a stored row written around it
// must not be able to replace them either (a differently cased name would not be overwritten below).
// `X-BubbleChat-Test` goes only on a test call: a stored one would mark every call as a test.
const OWN_HEADERS = new Set(["content-type", "idempotency-key", "x-bubblechat-test"]);

/** Sent with `1` on the calls of a «Try» conversation and on the editor's test call (TOL-D5), so a flow can branch without mapping a key. */
export const TEST_HEADER = "X-BubbleChat-Test";

export interface WebhookCall {
  id: string;
  url: string;
  method: HttpMethod;
  headers: readonly StoredHeader[];
  timeoutMs: number;
}

/** What came back, with the body still bytes: callers decide what to keep. A code, never a URL or a header. */
export type WebhookOutcome =
  | { ok: true; status: number; durationMs: number; body: Uint8Array; timeSaved: TimeSaved }
  | { ok: false; code: string; durationMs: number; status?: number; body?: Uint8Array };

/** The URL of a GET: the tool's own query first, then the call's values over it (a repeated name is replaced). */
function withQuery(url: string, values: Record<string, unknown>): string {
  const target = new URL(url);
  for (const [name, value] of Object.entries(values)) if (value !== undefined) target.searchParams.set(name, String(value));
  return target.href;
}

/**
 * Sends one call of a webhook tool: POST with the values as a JSON body, or GET with them in the query.
 * The secret headers are decrypted here and nowhere else (TOL-D6). `values` is the validated input with the
 * context over it, which wins. `test` adds `X-BubbleChat-Test: 1`.
 */
export async function sendWebhook(
  tool: WebhookCall,
  values: Record<string, unknown>,
  idempotencyKey: string,
  test: boolean,
  internalHosts: readonly string[],
  signal?: AbortSignal,
): Promise<WebhookOutcome> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  let configured: Record<string, string>;
  try {
    configured = Object.fromEntries(
      Object.entries(revealHeaders(tool.headers, headerAad(tool.id))).filter(([name]) => !OWN_HEADERS.has(name.toLowerCase())),
    );
  } catch (error) {
    if (error instanceof DecryptError) return { ok: false, code: "secret_unreadable", durationMs: elapsed() };
    throw error;
  }
  const post = tool.method === "POST";
  try {
    const response = await request({
      url: post ? tool.url : withQuery(tool.url, values),
      method: tool.method,
      // The ones the call depends on, which no configured header can replace.
      headers: { ...configured, ...(post && { "Content-Type": "application/json" }), "Idempotency-Key": idempotencyKey, ...(test && { [TEST_HEADER]: "1" }) },
      ...(post && { body: JSON.stringify(values) }),
      timeoutMs: tool.timeoutMs,
      maxResponseBytes: TOOL_LIMITS.maxResponseBytes,
      readHeaders: [TIME_SAVED_HEADER],
      internalHosts,
      signal,
    });
    const body = response.body ?? new Uint8Array();
    if (response.status >= 200 && response.status < 300) return { ok: true, status: response.status, durationMs: response.durationMs, body, timeSaved: timeSavedOf(response) };
    return { ok: false, code: `http_${response.status}`, status: response.status, durationMs: response.durationMs, body };
  } catch (error) {
    if (!(error instanceof OutboundError)) throw error;
    return { ok: false, code: error.code, durationMs: elapsed() };
  }
}

// Failures before a request reaches the target: a test that ends in one of them sent nothing (TOL-D9).
const NOT_SENT = new Set(["secret_unreadable", "invalid_url", "invalid_request", "blocked_address", "dns_failed"]);

/** Whether a failure code means nothing reached the target. */
export const notSent = (code: string) => NOT_SENT.has(code);

/** Whether a request reached the target, so that it may have had effects. */
export const wasSent = (outcome: WebhookOutcome) => outcome.ok || !notSent(outcome.code);

/** A 2xx body: JSON if it parses, else the text. */
export function dataOf(body: Uint8Array): unknown {
  const text = new TextDecoder().decode(body);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The first `limit` bytes as text, cut where a character starts, so the preview never ends in half of one. */
export function previewOf(body: Uint8Array, limit: number = TOOL_LIMITS.previewBytes): string {
  let end = Math.min(body.length, limit);
  // A continuation byte is 10xxxxxx: the cut falls inside a character until the byte at it starts one.
  while (end > 0 && end < body.length && (body[end] ?? 0) >> 6 === 0b10) end--;
  return new TextDecoder().decode(body.subarray(0, end));
}
