export type UploadVerdict = "ok" | "forbidden" | "length_required" | "too_large";

/** What can be decided about an upload before reading its body: same origin as the panel's public URL, and a declared length within maxBytes. */
export function uploadVerdict(
  request: { origin: string | null; contentLength: string | null },
  limits: { publicOrigin: string | undefined; maxBytes: number },
): UploadVerdict {
  if (limits.publicOrigin === undefined || request.origin !== limits.publicOrigin) return "forbidden";
  if (request.contentLength === null || !/^\d{1,15}$/.test(request.contentLength)) return "length_required";
  return Number(request.contentLength) > limits.maxBytes ? "too_large" : "ok";
}

/** The panel's origin, from its public URL (the Host header is the client's to choose). */
export function publicOrigin(env: Partial<Record<string, string>> = process.env): string | undefined {
  const url = URL.parse(env.BUBBLECHAT_PUBLIC_URL ?? "");
  return url === null || url.origin === "null" ? undefined : url.origin;
}
