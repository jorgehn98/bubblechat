import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { Agent as HttpAgent, request as httpRequest, type IncomingMessage } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";

import { isPublicAddress } from "./address";
import { OutboundError } from "./errors";
import { resolveTarget } from "./target";

export interface OutboundRequest {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  /** One deadline for the whole call: DNS, connect, TLS, sending and reading. */
  timeoutMs: number;
  /** Omitted or 0: the response body is not read and `body` is undefined. */
  maxResponseBytes?: number;
  /** The instance's internal hosts: reachable over `http:` and exempt from address checks. */
  internalHosts: readonly string[];
}

export interface OutboundResponse {
  status: number;
  durationMs: number;
  body?: Uint8Array;
}

// Dedicated agents: without `proxyEnv` an agent never uses a proxy, even when the
// global agent was built from NODE_USE_ENV_PROXY / --use-env-proxy or replaced by
// http.setGlobalProxyFromEnv(). A proxy would resolve the host itself and bypass
// the pinned lookup. No keep-alive, so every call resolves and validates again.
const httpAgent = new HttpAgent({ keepAlive: false });
const httpsAgent = new HttpsAgent({ keepAlive: false });

/**
 * Resolves with dns.lookup and refuses the whole call if ANY address is not
 * public, then hands exactly the validated addresses to the socket, so there is
 * no second resolution an attacker could rebind. `net` asks for `all: true`
 * when autoSelectFamily (happy eyeballs) is on and for one address otherwise.
 */
export const pinnedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
    if (error) return callback(error, "");
    if (addresses.length === 0) return callback(new OutboundError("dns_failed"), "");
    if (!addresses.every(({ address }) => isPublicAddress(address))) {
      return callback(new OutboundError("blocked_address"), "");
    }
    if (options.all) return callback(null, addresses);
    const [first] = addresses as [LookupAddress];
    callback(null, first.address, first.family);
  });
};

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
 * Sends one request to an outbound target. Redirects are refused, private
 * addresses are blocked (unless the host is internal) and the module never logs.
 */
export async function request(input: OutboundRequest): Promise<OutboundResponse> {
  const started = performance.now();
  const { url, internal } = resolveTarget(input.url, input.internalHosts);
  const cap = input.maxResponseBytes ?? 0;
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    // Internal host names use plain resolution; IP literals never reach `lookup`.
    // For https, SNI and certificate checks still use the URL's host name.
    const req = send(url, {
      method: input.method,
      headers: input.headers,
      agent: url.protocol === "https:" ? httpsAgent : httpAgent,
      lookup: internal ? undefined : pinnedLookup,
    });

    const timer = setTimeout(() => fail(new OutboundError("timeout")), input.timeoutMs);

    function fail(error: unknown) {
      clearTimeout(timer);
      reject(toOutboundError(error));
      req.destroy();
    }

    function succeed(response: OutboundResponse) {
      clearTimeout(timer);
      resolve(response);
    }

    req.on("error", fail);
    req.on("response", (res: IncomingMessage) => {
      res.on("error", fail);
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) return fail(new OutboundError("redirect_refused"));
      if (cap <= 0) {
        succeed({ status, durationMs: elapsedMs(started) });
        req.destroy();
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
        succeed({ status, durationMs: elapsedMs(started), body: new Uint8Array(body.buffer, body.byteOffset, body.length) });
      });
    });

    req.end(input.body);
  });
}