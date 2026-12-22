import { handleAuthRequest } from "@/cores/access";

import { readBody } from "../../widget/_lib/request";

/** Room for an email and a password many times over. */
const MAX_BODY_BYTES = 16 * 1024;

export const GET = handleAuthRequest;

/** Better Auth reads the whole body before checking anything, so the cap goes first (ACC-D15). */
export async function POST(request: Request): Promise<Response> {
  const body = await readBody(request, MAX_BODY_BYTES);
  if (body === null) return Response.json({ error: "too_large" }, { status: 413, headers: { "Cache-Control": "no-store" } });
  return handleAuthRequest(
    new Request(request.url, {
      method: request.method,
      headers: request.headers,
      // Signing out has no body: an empty one would be parsed as JSON and refused.
      body: body.length > 0 ? body : undefined,
    }),
  );
}
