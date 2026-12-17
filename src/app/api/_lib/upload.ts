/**
 * Shared upload plumbing for the panel and the ingest API: request size and origin checks, a bounded
 * multipart reader with a deadline, and the in-process slots and turns that limit how many bodies are
 * received at once. The instances live here so every route that imports them shares the same pools.
 */

export type UploadVerdict = "ok" | "forbidden" | "length_required" | "too_large";

/**
 * What can be decided about a panel upload before reading its body: the request must come from the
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

/** The body is larger than the route accepts, declared or streamed. */
export class UploadTooLarge extends Error {
  constructor() {
    super("upload_too_large");
    this.name = "UploadTooLarge";
  }
}

/** The body was not a multipart form. */
export class InvalidMultipart extends Error {
  constructor() {
    super("invalid_multipart");
    this.name = "InvalidMultipart";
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

/** The declared Content-Length in bytes, when the header is digits; 16+ digits are a number far over any cap. */
export function declaredContentLength(request: Pick<Request, "headers">): number | null {
  const value = request.headers.get("content-length")?.trim() ?? "";
  if (!/^\d+$/.test(value)) return null;
  return Number(value);
}

/**
 * Reads a request body whole, never more than `maxBytes` bytes (declared or streamed), and gives up with
 * UploadTimeout past `deadlineMs`. A declared length over the cap refuses before reading anything; a stream
 * that grows past it is cancelled. The buffer is bounded by the cap.
 */
export async function readBoundedBody(
  request: Request,
  maxBytes: number,
  deadlineMs: number = BODY_DEADLINE_MS,
): Promise<Buffer> {
  const declared = declaredContentLength(request);
  if (declared !== null && declared > maxBytes) throw new UploadTooLarge();
  const body = request.body;
  if (body === null) return Buffer.alloc(0);
  const reader = body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      void reader.cancel().catch(() => {});
      reject(new UploadTimeout());
    }, deadlineMs);
  });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), timeout]);
      if (expired) throw new UploadTimeout();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new UploadTooLarge();
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
  }
  return Buffer.concat(chunks);
}

/**
 * The multipart form of an API request: a multipart body within `maxBytes`, read with a deadline, or
 * UploadTooLarge / UploadTimeout / InvalidMultipart. Unlike the panel's `readFormData`, it has a byte cap
 * and does not ask for an Origin header.
 */
export async function readMultipart(
  request: Request,
  { maxBytes, deadlineMs = BODY_DEADLINE_MS }: { maxBytes: number; deadlineMs?: number },
): Promise<FormData> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\b/i.test(contentType)) throw new InvalidMultipart();
  const body = await readBoundedBody(request, maxBytes, deadlineMs);
  try {
    // A Buffer is an ArrayBufferView at runtime; TS's DOM types only admit an ArrayBuffer-backed view here.
    return await new Response(body as unknown as BodyInit, { headers: { "content-type": contentType } }).formData();
  } catch {
    throw new InvalidMultipart();
  }
}

/**
 * A counter of uploads being read and processed at once, in this process, across the catalogue and the
 * knowledge routes. Reading and parsing or extracting a 20 MB file costs memory and a good share of a
 * second, so a few at a time are enough and the rest are told to try again, without their body being read.
 * A user holds at most one place: with two global places, two slow uploads of one account would otherwise
 * leave every other client without uploads.
 */
export interface Slots {
  /**
   * A release function when there is room and `owner` holds no place yet (call it exactly once, in a
   * `finally`), else null.
   */
  tryAcquire(owner: string): (() => void) | null;
}

/** At most this many uploads are read and parsed at once. */
export const MAX_PARALLEL_UPLOADS = 2;

export function createSlots(max: number): Slots {
  const held = new Set<string>();
  return {
    tryAcquire(owner) {
      if (held.size >= max || held.has(owner)) return null;
      held.add(owner);
      let released = false;
      return () => {
        // A second call must not free another upload's place.
        if (released) return;
        released = true;
        held.delete(owner);
      };
    },
  };
}

/** The routes': one set per process, which is also the instance (one replica), shared by every upload route. */
export const uploadSlots = createSlots(MAX_PARALLEL_UPLOADS);

/** A user has one upload being received at a time: a slow body of one account cannot hold several places. No cap across users here. */
export const userUploads = createSlots(Number.POSITIVE_INFINITY);

/** Uploads read and stored at once: a 20 MB body is held in memory a few times over while it is received. */
export const READS_AT_ONCE = 2;

export interface Turns {
  /** Waits for a turn, first come first served, and resolves to a release function (call it exactly once, in a `finally`). */
  take(): Promise<() => void>;
}

/**
 * A line for receiving uploads: at most `max` at once, and the rest wait without their body being read, so
 * nobody is refused for coming at the same moment as others. Extracting what they carry is a different queue
 * (KNO-D2): by the time a body is read here, its file only has to be stored.
 */
export function createTurns(max: number): Turns {
  let running = 0;
  const waiting: (() => void)[] = [];
  return {
    async take() {
      if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
      else running += 1;
      let released = false;
      return () => {
        // A second call must not hand the place over twice.
        if (released) return;
        released = true;
        // The next in line inherits the place; the count only drops when nobody waits.
        const next = waiting.shift();
        if (next) next();
        else running -= 1;
      };
    },
  };
}

export const readTurns = createTurns(READS_AT_ONCE);
