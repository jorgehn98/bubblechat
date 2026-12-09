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

/** How long a client has to send the body of an upload once the slot is taken: 20 MB in a minute is about 2.7 Mbit/s. */
export const BODY_DEADLINE_MS = 60_000;

/** The body of an upload did not arrive in time. */
export class UploadTimeout extends Error {
  constructor() {
    super("upload_timeout");
    this.name = "UploadTimeout";
  }
}

/**
 * `request.formData()` with a deadline for the whole body. A client that declares 20 MB and sends a byte a
 * second would otherwise hold its place until the server's request timeout. On expiry the read of the
 * socket is cancelled and UploadTimeout is thrown; any other failure (not a multipart body) is the one
 * `formData()` throws.
 */
export async function readFormData(request: Request, deadlineMs: number = BODY_DEADLINE_MS): Promise<FormData> {
  const body = request.body;
  if (body === null) return request.formData();
  const source = body.getReader();
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setTimeout(() => {
        expired = true;
        controller.error(new UploadTimeout());
        void source.cancel().catch(() => {});
      }, deadlineMs);
    },
    async pull(controller) {
      const { done, value } = await source.read();
      if (expired) return;
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: (reason) => source.cancel(reason),
  });
  try {
    return await new Response(stream, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch (error) {
    throw expired ? new UploadTimeout() : error;
  } finally {
    clearTimeout(timer);
  }
}
