import { BlockList, isIP } from "node:net";

import { getEnv } from "@/platform/config/env";

export interface ClientIpConfig {
  /** A header the reverse proxy sets and overwrites (BUBBLECHAT_CLIENT_IP_HEADER), lowercase. */
  header?: string | undefined;
  /** IPs or CIDR ranges of the proxies that append to x-forwarded-for (BUBBLECHAT_TRUSTED_PROXIES). */
  trustedProxies: readonly string[];
}

/** BlockList of the trusted proxies, split by family because addSubnet needs it. */
function trustList(entries: readonly string[]): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [address = "", prefix] = entry.split("/");
    const type = isIP(address) === 6 ? "ipv6" : "ipv4";
    if (prefix === undefined) list.addAddress(address, type);
    else list.addSubnet(address, Number(prefix), type);
  }
  return list;
}

/**
 * The visitor's IP address, or null when it cannot be told. Pure: the configuration is a parameter.
 *
 * - With a client IP header (set and overwritten by the proxy), that header, if it holds an IP.
 * - Otherwise x-forwarded-for, which the preload rewrites from the TCP peer (client-ip.ts), read
 *   from the right: trusted proxies are skipped and the first address that is not one is the
 *   client. The leftmost entry is never taken for granted, since the client writes it. An entry
 *   that is not an IP before that point makes the whole chain untrustworthy (null).
 */
export function resolveClientIp(headers: Headers, { header, trustedProxies }: ClientIpConfig): string | null {
  if (header) {
    const value = headers.get(header)?.trim() ?? "";
    return isIP(value) === 0 ? null : value;
  }
  const trusted = trustList(trustedProxies);
  const chain = (headers.get("x-forwarded-for") ?? "").split(",");
  for (const raw of chain.toReversed()) {
    const entry = raw.trim();
    const family = isIP(entry);
    if (family === 0) return null;
    if (!trusted.check(entry, family === 6 ? "ipv6" : "ipv4")) return entry;
  }
  return null;
}

/** The visitor's IP address as configured for this instance, or null. Callers fail closed on null. */
export function clientIp(headers: Headers): string | null {
  const env = getEnv();
  return resolveClientIp(headers, { header: env.BUBBLECHAT_CLIENT_IP_HEADER, trustedProxies: env.BUBBLECHAT_TRUSTED_PROXIES });
}
