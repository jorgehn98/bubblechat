import { lookup as systemLookup, Resolver, type LookupAddress } from "node:dns";
import { Agent as HttpAgent, request as httpRequest, type ClientRequest, type IncomingMessage } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest, type RequestOptions } from "node:https";
import { isIP, type LookupFunction } from "node:net";

import { isPublicAddress } from "./address";
import { OutboundError } from "./errors";
import { resolveTarget } from "./target";

export interface OutboundRequest {
  url: string;
  method: string;
  /** Framing, routing and hop-by-hop headers (Host, Content-Length, Proxy-*…) are refused. */
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  /** One deadline for the whole call: DNS, connect, TLS, sending and reading. Integer ms. */
  timeoutMs: number;
  /** Omitted or 0: the response body is not read and `body` is undefined. */
  maxResponseBytes?: number;
  /** The instance's internal hosts: reachable over `http:` and exempt from address checks. */
  internalHosts: readonly string[];
  /** Already aborted: rejects with `aborted` before connecting. Aborted in flight: the request is destroyed and rejects the same way. */
  signal?: AbortSignal;
  /**
   * Also return the response headers. Off by default: a caller that does not read them is not affected by their count
   * or size. On, a response with more than 64 header names or 8 KB of names and values fails with `response_too_large`.
   */
  collectHeaders?: boolean;
  /** Also return these response headers, and only these. Unlike `collectHeaders`, it never changes the outcome of the call, whatever the server sends. */
  readHeaders?: readonly string[];
}

export interface OutboundResponse {
  status: number;
  durationMs: number;
  /** Only with `collectHeaders`. Lowercase names; repeated headers joined with ", ". At most 64 names and 8 KB of names and values, or the call fails with `response_too_large`. */
  headers?: Record<string, string>;
  /** Only with `readHeaders`: every requested name, in lowercase, to its values as sent, in order; empty when the header did not come. */
  readHeaders?: Record<string, string[]>;
  body?: Uint8Array;
}

const MAX_RESPONSE_HEADERS = 64;
const MAX_RESPONSE_HEADER_BYTES = 8192;

// The largest delay setTimeout accepts; anything above fires at once.
const MAX_TIMEOUT_MS = 2_147_483_647;

// Headers that frame the message or route it belong to this module. A caller's
// Host would also become the TLS server name and smuggle a different authority.
const forbiddenHeaders = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "te",
  "upgrade",
  "content-length",
  "trailer",
]);

// Dedicated agents: without `proxyEnv` an agent never uses a proxy, even when the
// global agent was built from NODE_USE_ENV_PROXY / --use-env-proxy or replaced by
// http.setGlobalProxyFromEnv(). A proxy would resolve the host itself and bypass
// the pinned lookup. No keep-alive, so every call resolves and validates again.
const httpAgent = new HttpAgent({ keepAlive: false });
const httpsAgent = new HttpsAgent({ keepAlive: false });

export interface PinnedLookup {
  lookup: LookupFunction;
  /** Cancels the outstanding DNS queries, if any. */
  cancel(): void;
}

/**
 * A `lookup` for targets outside the instance. It queries A and AAAA with its own
 * c-ares Resolver: those queries run on the event loop, not on libuv's 4-thread
 * pool where dns.lookup's getaddrinfo would let a target whose DNS never answers
 * stall fs and crypto for the whole app. Up to three tries, the first of 2 s, so one
 * lost UDP packet does not fail the call; `cancel` ends them at the call's deadline.
 *
 * The whole call is refused if ANY address is not public; otherwise exactly the
 * validated addresses go to the socket, so there is no second resolution an
 * attacker could rebind. `net` asks for `all: true` when autoSelectFamily (happy
 * eyeballs) is on and for one address otherwise.
 */
export function createPinnedLookup(): PinnedLookup {
  let resolver: Resolver | undefined;
  const lookup: LookupFunction = (hostname, options, callback) => {
    const current = new Resolver({ timeout: 2000, tries: 3 });
    resolver = current;
    // A family that fails or has no records (ENODATA, ENOTFOUND, SERVFAIL…) only
    // counts as empty: the call fails when neither family answers.
    const answers: LookupAddress[][] = [[], []];
    let pending = 2;
    const collect = (slot: number, family: 4 | 6) => (error: Error | null, addresses: string[]) => {
      if (!error) answers[slot] = addresses.map((address) => ({ address, family }));
      if (--pending > 0) return;
      const all = answers.flat();
      if (all.length === 0) return callback(new OutboundError("dns_failed"), "");
      if (!all.every(({ address }) => isPublicAddress(address))) {
        return callback(new OutboundError("blocked_address"), "");
      }
      if (options.all) return callback(null, all);
      const [first] = all as [LookupAddress];
      callback(null, first.address, first.family);
    };
    current.resolve4(hostname, collect(0, 4));
    current.resolve6(hostname, collect(1, 6));
  };
  return { lookup, cancel: () => resolver?.cancel() };
}

const elapsedMs = (since: number) => Math.round(performance.now() - since);

const dnsErrorCodes = new Set(["ENOTFOUND", "EAI_AGAIN", "EAI_FAIL", "EAI_NONAME", "ENODATA", "ESERVFAIL"]);

// A fresh error without `cause`: Node's errors name the host (ENOTFOUND) or the address.
function toOutboundError(error: unknown): OutboundError {
  if (error instanceof OutboundError) return error;
  const { code, syscall } = (error ?? {}) as NodeJS.ErrnoException;
  if (syscall === "getaddrinfo" || (code && dnsErrorCodes.has(code))) return new OutboundError("dns_failed");
  return new OutboundError("network");
}

/**
 * Folds Node's raw name/value pairs into one record. Past the bounds it returns
 * undefined: a server that sends that many headers is refused, not truncated, so
 * a caller never acts on a partial view of what the server said.
 */
function collectHeaders(rawHeaders: readonly string[]): Record<string, string> | undefined {
  const merged = new Map<string, string>();
  let size = 0;
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    const name = rawHeaders[i]!.toLowerCase();
    const value = rawHeaders[i + 1]!;
    size += name.length + value.length;
    if (size > MAX_RESPONSE_HEADER_BYTES) return undefined;
    const previous = merged.get(name);
    if (previous === undefined && merged.size >= MAX_RESPONSE_HEADERS) return undefined;
    merged.set(name, previous === undefined ? value : `${previous}, ${value}`);
  }
  // fromEntries defines own properties, so a header named __proto__ stays data.
  return Object.fromEntries(merged);
}

/** Every value of the named headers. Read from the raw pairs because Node joins or drops repeated ones. */
function pickHeaders(rawHeaders: readonly string[], names: readonly string[]): Record<string, string[]> {
  const picked = new Map(names.map((name): [string, string[]] => [name.toLowerCase(), []]));
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) picked.get(rawHeaders[i]!.toLowerCase())?.push(rawHeaders[i + 1]!);
  return Object.fromEntries(picked);
}

function checkHeaders(headers: Record<string, string> | undefined): void {
  for (const name of Object.keys(headers ?? {})) {
    const lower = name.toLowerCase();
    if (forbiddenHeaders.has(lower) || lower.startsWith("proxy-")) throw new OutboundError("invalid_request");
  }
}

/**
 * Sends one request to an outbound target. Redirects are refused, private
 * addresses are blocked (unless the host is internal) and the module never logs.
 * A `timeoutMs` that is not an integer from 1 to 2147483647 is a programming
 * error and rejects with a TypeError.
 */
export async function request(input: OutboundRequest): Promise<OutboundResponse> {
  const { timeoutMs } = input;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new TypeError("timeoutMs must be an integer from 1 to 2147483647");
  }
  const started = performance.now();
  const { url, host, internal } = resolveTarget(input.url, input.internalHosts);
  // One plain copy, so the names checked are exactly the names sent (a getter or
  // Proxy cannot change them between the check and the request).
  const headers = input.headers ? { ...input.headers } : undefined;
  checkHeaders(headers);
  if (input.signal?.aborted) throw new OutboundError("aborted");
  const cap = input.maxResponseBytes ?? 0;
  const secure = url.protocol === "https:";
  const pinned = internal ? undefined : createPinnedLookup();

  return new Promise((resolve, reject) => {
    let req: ClientRequest | undefined;
    const timer = setTimeout(() => fail(new OutboundError("timeout")), timeoutMs);
    const onAbort = () => fail(new OutboundError("aborted"));
    input.signal?.addEventListener("abort", onAbort, { once: true });

    function settle() {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
      pinned?.cancel();
    }

    function fail(error: unknown) {
      settle();
      reject(toOutboundError(error));
      req?.destroy();
    }

    function succeed(response: OutboundResponse) {
      settle();
      resolve(response);
    }

    const options: RequestOptions = {
      method: input.method,
      headers,
      agent: secure ? httpsAgent : httpAgent,
      // Internal names keep the system resolver (compose service names, /etc/hosts);
      // IP literals never reach `lookup`.
      lookup: pinned?.lookup ?? systemLookup,
      // The certificate is always checked against the URL's host name, whatever
      // address the lookup pinned. IP literals send no SNI.
      servername: secure && !isIP(host) ? url.hostname : undefined,
    };
    try {
      // Throws synchronously on an invalid method or header name or value.
      req = secure ? httpsRequest(url, options) : httpRequest(url, options);
    } catch {
      return fail(new OutboundError("invalid_request"));
    }

    let answered = false;
    req.on("error", fail);
    // A 101 nobody asked for closes the request with neither an error nor a response.
    req.on("close", () => {
      if (!answered) fail(new OutboundError("network"));
    });
    req.on("response", (res: IncomingMessage) => {
      answered = true;
      res.on("error", fail);
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) return fail(new OutboundError("redirect_refused"));
      const responseHeaders = input.collectHeaders ? collectHeaders(res.rawHeaders) : undefined;
      if (input.collectHeaders && !responseHeaders) return fail(new OutboundError("response_too_large"));
      const asked = { ...(responseHeaders && { headers: responseHeaders }), ...(input.readHeaders && { readHeaders: pickHeaders(res.rawHeaders, input.readHeaders) }) };
      if (cap <= 0) {
        succeed({ status, durationMs: elapsedMs(started), ...asked });
        req?.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > cap) return fail(new OutboundError("response_too_large"));
        chunks.push(chunk);
      });
      res.on("end", () => {
        const body = Buffer.concat(chunks);
        succeed({ status, durationMs: elapsedMs(started), ...asked, body: new Uint8Array(body.buffer, body.byteOffset, body.length) });
      });
    });

    try {
      // Throws synchronously on a body that is neither a string nor bytes.
      req.end(input.body);
    } catch {
      fail(new OutboundError("invalid_request"));
    }
  });
}