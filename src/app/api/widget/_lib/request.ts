/** The bearer token of an `Authorization` header, or null when there is none or it is not a bearer. */
export function bearerToken(request: Request): string | null {
  const match = /^Bearer ([^\s]+)$/i.exec(request.headers.get("authorization")?.trim() ?? "");
  return match?.[1] ?? null;
}

/** The whole body, or null once it passes `maxBytes`, declared or streamed: the rest is never buffered. */
export async function readBody(request: Request, maxBytes: number): Promise<Buffer<ArrayBuffer> | null> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the stream.
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Largest body any widget route accepts: a turn is 2000 characters plus a language tag. */
const MAX_BODY_BYTES = 16 * 1024;

/**
 * The JSON object in the request body, or null if it has none, is not valid JSON, is not an object
 * (an array included) or is over 16 KB. It stops reading at the cap instead of buffering the rest.
 */
export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const body = await readBody(request, MAX_BODY_BYTES);
  if (body === null) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
