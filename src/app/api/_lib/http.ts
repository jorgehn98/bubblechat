/** JSON answers of the ingest API: always uncached and never with CORS. */
export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** The one answer to a method other than POST on an ingest route. */
export const methodNotAllowed = () => json(405, { error: "method_not_allowed" }, { Allow: "POST" });
