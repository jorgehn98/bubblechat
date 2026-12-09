export type UploadVerdict = "ok" | "forbidden" | "length_required" | "too_large";

/**
 * What can be decided about an upload before reading its body: the request must come from the
 * panel's own origin (a form of another site cannot post here), and it must declare a length
 * within `maxBytes`, so a body that is too big or has no known size is never read.
 */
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
