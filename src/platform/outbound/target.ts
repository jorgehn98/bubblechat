import { isIP, isIPv6 } from "node:net";

import { isPublicAddress } from "./address";
import { OutboundError } from "./errors";

const MAX_URL_LENGTH = 2048;

const stripBrackets = (host: string) => host.replace(/^\[|\]$/g, "");

// The list should already hold lowercase names and compressed IPv6 without
// brackets; normalise anyway so a stray format never turns into a mismatch.
// An entry the URL parser refuses (an IPv6 zone id, say) can never equal a URL
// host, so it is dropped instead of breaking every call.
function normaliseHosts(hosts: readonly string[]): Set<string> {
  const normalised = new Set<string>();
  for (const entry of hosts) {
    const host = stripBrackets(entry.trim().toLowerCase());
    const canonical = isIPv6(host) ? URL.parse(`http://[${host}]`)?.hostname : host;
    if (canonical) normalised.add(stripBrackets(canonical));
  }
  return normalised;
}

export interface Target {
  url: URL;
  /** `url.hostname` without IPv6 brackets. */
  host: string;
  /** A host from the instance's internal list: no address checks, `http:` allowed. */
  internal: boolean;
}

export function resolveTarget(raw: string, internalHosts: readonly string[]): Target {
  // A backslash is a path separator to the WHATWG parser but not to every other
  // parser that may see the stored URL, so it is refused rather than normalised.
  if (raw.length > MAX_URL_LENGTH || raw.includes("\\")) throw new OutboundError("invalid_url");
  const url = URL.parse(raw);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) throw new OutboundError("invalid_url");
  if (url.username || url.password) throw new OutboundError("invalid_url");

  // WHATWG URL already canonicalises IPv4 shorthands (127.1, 0x7f000001, 2130706433…)
  // to dotted form, lowercases names and rejects IPv6 zone ids.
  const host = stripBrackets(url.hostname);
  if (!host) throw new OutboundError("invalid_url");

  const internal = normaliseHosts(internalHosts).has(host);
  if (url.protocol === "http:" && !internal) throw new OutboundError("invalid_url");
  // Node connects to IP literals without calling `lookup`, so they are judged here.
  if (!internal && isIP(host) && !isPublicAddress(host)) throw new OutboundError("blocked_address");
  return { url, host, internal };
}

/**
 * Checks a URL before it is stored as an outbound target. Host names are only
 * resolved when the request is made; IP literals are judged now.
 */
export function validateTargetUrl(url: string, internalHosts: readonly string[]): URL {
  return resolveTarget(url, internalHosts).url;
}
