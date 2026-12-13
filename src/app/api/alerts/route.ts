import { ingestAlert } from "@/cores/alerts";
import { safeErrorCode } from "@/platform/db";

import { bearerToken, readBody } from "../widget/_lib/request";

// Where the operator's automations (an n8n error workflow) report failures (docs/guides/alerts.md). The key in
// `Authorization: Bearer` names the client; no cookie, no CORS. Nothing of the body, the key or the headers is
// ever logged: an alert may hold personal data.

const MAX_BODY_BYTES = 16 * 1024;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** The body as JSON, or undefined when it is not: the core answers that as an invalid body. */
function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    return undefined;
  }
}

/** The checks run in this order: size, key, the key's rate, body, bot. */
async function answer(request: Request): Promise<Response> {
  const body = await readBody(request, MAX_BODY_BYTES);
  if (body === null) return json(413, { error: "too_large" });
  const result = await ingestAlert({ key: bearerToken(request) ?? "", body: parseJson(body) });
  switch (result.kind) {
    case "accepted":
      return json(202, { id: result.id });
    case "unauthorized":
      return json(401, { error: "unauthorized" }, { "WWW-Authenticate": "Bearer" });
    case "limited":
      return json(429, { error: "rate_limited" }, { "Retry-After": String(result.retryAfterSeconds) });
    case "invalid":
      return json(400, { error: "invalid_body", fields: result.fields });
    case "bot_not_found":
      return json(422, { error: "bot_not_found" });
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    return await answer(request);
  } catch (error) {
    console.error(`Alert request failed: ${safeErrorCode(error)}`);
    return json(500, { error: "internal" });
  }
}

const methodNotAllowed = () => json(405, { error: "method_not_allowed" }, { Allow: "POST" });

export { methodNotAllowed as DELETE, methodNotAllowed as GET, methodNotAllowed as HEAD, methodNotAllowed as OPTIONS, methodNotAllowed as PATCH, methodNotAllowed as PUT };