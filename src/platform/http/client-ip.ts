import { subscribe } from "node:diagnostics_channel";
import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";

/**
 * Next.js only fills x-forwarded-for with the socket address when the client
 * sent none (base-server: `??=`), so as received it is whatever the client
 * wants. Loaded before the server (node --import), this rewrites it on every
 * request from the TCP peer, the one address the client cannot choose:
 *
 * - without trusted proxies, the header becomes the peer address alone;
 * - with BUBBLECHAT_TRUSTED_PROXIES, the peer is appended to the received
 *   chain, and Better Auth walks it from the right past the trusted hops
 *   (advanced.ipAddress.trustedProxies) to the first address it does not trust.
 */
export function forwardedFor(received: string | undefined, peer: string | undefined, trustsProxies: boolean): string | undefined {
  if (!peer) return undefined;
  const chain = received?.trim();
  return trustsProxies && chain ? `${chain}, ${peer}` : peer;
}

const INSTALLED = Symbol.for("bubblechat.client-ip");
// Symbol.for: the preload bundle and the server's own copy of this module share the flag.
const holder = globalThis as typeof globalThis & { [INSTALLED]?: boolean };

/** Starts rewriting x-forwarded-for on every request of every HTTP server in this process. */
export function installClientIpChannel(): void {
  if (holder[INSTALLED]) return;
  subscribe("http.server.request.start", (message) => {
    const { request, socket } = message as { request: IncomingMessage; socket: Socket };
    const received = request.headers["x-forwarded-for"];
    const value = forwardedFor(
      Array.isArray(received) ? received.join(", ") : received,
      socket.remoteAddress,
      Boolean(process.env.BUBBLECHAT_TRUSTED_PROXIES?.trim()),
    );
    if (value === undefined) delete request.headers["x-forwarded-for"];
    else request.headers["x-forwarded-for"] = value;
  });
  holder[INSTALLED] = true;
}

/** True once installClientIpChannel ran in this process. */
export function clientIpChannelInstalled(): boolean {
  return holder[INSTALLED] === true;
}