import type { PublicStatus } from "@/cores/publication";
import { safeErrorCode } from "@/platform/db";

// Mirrors ApiErrorCode of widget/src/api/types.ts (tests/unit/public-config-contract.test.ts compares them).
export type ErrorCode = "origin_denied" | "forbidden" | "not_found" | "unauthorized" | "not_active" | "in_progress" | "retry_required" | "superseded" | "rate_limited" | "invalid" | "internal";

const STATUS: Record<ErrorCode, number> = {
  invalid: 400,
  unauthorized: 401,
  origin_denied: 403,
  forbidden: 403,
  not_found: 404,
  not_active: 409,
  in_progress: 409,
  retry_required: 409,
  superseded: 409,
  rate_limited: 429,
  internal: 500,
};

/**
 * The request's `Origin`, echoed in the CORS headers of the responses that may carry them, or null
 * for a response without any. The value is never trusted on its own: an authorized origin comes from
 * appearances.authorizeOrigin, and the few answers that echo it before that (see docs/widget-api.md)
 * carry nothing but a generic body.
 */
export type Cors = string | null;

/** Header that tells the widget the opaque reference of the assistant message a turn is about to store. */
export const MESSAGE_REF_HEADER = "X-BubbleChat-Message-Ref";

/** Headers of every response to an origin that may read it. Never credentials, never `*`. */
function corsHeaders(origin: Cors): Record<string, string> {
  return origin === null ? {} : { "Access-Control-Allow-Origin": origin, "Access-Control-Expose-Headers": `Retry-After, ${MESSAGE_REF_HEADER}` };
}

export function json(body: unknown, { status = 200, cors = null, headers = {} }: { status?: number; cors?: Cors; headers?: Record<string, string> } = {}): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", Vary: "Origin", ...corsHeaders(cors), ...headers },
  });
}

export function apiError(
  code: ErrorCode,
  { cors = null, retryAfterSeconds, ...details }: { cors?: Cors; retryAfterSeconds?: number; status?: PublicStatus; attempt?: number; answer?: { text: string; ref?: string } } = {},
): Response {
  return json({ error: { code }, ...details }, {
    status: STATUS[code],
    cors,
    headers: retryAfterSeconds === undefined ? {} : { "Retry-After": String(retryAfterSeconds) },
  });
}

/** The answer of every unknown route: no CORS, so nothing here is readable from another origin. */
export function notFound(): Response {
  return Response.json({ error: { code: "not_found" } }, { status: STATUS.not_found, headers: { "Cache-Control": "no-store" } });
}

/** The `Origin` of the request, or null when it has none. */
export const originOf = (request: Request): string | null => request.headers.get("origin") || null;

/** Response of a turn that streams: plain text, never buffered or transformed by a proxy. */
export function textStream(body: ReadableStream<Uint8Array>, cors: Cors, messageRef: string | null): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
      Vary: "Origin",
      ...(messageRef === null ? {} : { [MESSAGE_REF_HEADER]: messageRef }),
      ...corsHeaders(cors),
    },
  });
}

/** Answers a CORS preflight. The appearance is unknown here: authorization happens on the real request. */
export function preflight(request: Request): Response {
  const origin = originOf(request);
  if (origin === null) return apiError("origin_denied");
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    },
  });
}

/** What a handler tells the wrapper about the answer it would give, so a failure is answered the same way. */
export interface RouteContext {
  cors: Cors;
}

/**
 * Runs a handler; anything it throws becomes a generic 500 with only an error code in the log
 * (never the error itself, which may hold a visitor's text), CORS included once the handler
 * had settled who may read the answer.
 */
export async function route(handler: (context: RouteContext) => Promise<Response>): Promise<Response> {
  const context: RouteContext = { cors: null };
  try {
    return await handler(context);
  } catch (error) {
    console.error(`Widget API request failed: ${safeErrorCode(error)}`);
    return apiError("internal", { cors: context.cors });
  }
}

const MISSING_IP_LOG_INTERVAL_MS = 60_000;
let lastMissingIpLog = -Infinity;

/**
 * The client IP could not be told: the limits cannot work, so the request fails closed. A broken proxy
 * setup makes every request land here, so the log line is written once a minute per process.
 */
export function missingClientIp(cors: Cors): Response {
  const now = Date.now();
  if (now - lastMissingIpLog >= MISSING_IP_LOG_INTERVAL_MS) {
    lastMissingIpLog = now;
    console.error("widget.client_ip_missing");
  }
  return apiError("internal", { cors });
}
