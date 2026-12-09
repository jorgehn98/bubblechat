import { isIP } from "node:net";

import { z } from "zod";

export const MAX_DOMAINS = 20;

// Everything ASCII except letters, digits, "-" and "."; non-ASCII passes for IDN and is checked after the URL parser has converted it.
// oxlint-disable-next-line no-control-regex
const HOST_CHARS = /^[^\u0000-\u002c\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007f]+$/;
const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const hostname = new RegExp(`^(?=.{1,253}$)${label}(?:\\.${label})*$`);
const numericLastLabel = /\.(?:\d+|0x[0-9a-f]*)$/;

/**
 * The canonical form of a domain entry, or null if it is not one: a host name, lowercase and
 * punycode for IDN, without scheme, port, path, credentials or wildcard. `localhost` is the
 * only host without a dot; IP addresses (and spellings a URL parser reads as one) are rejected.
 */
export function normalizeDomain(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const entry = input.trim();
  if (!HOST_CHARS.test(entry)) return null;
  const host = URL.parse(`https://${entry}`)?.hostname;
  if (host === undefined || !hostname.test(host) || isIP(host) !== 0 || numericLastLabel.test(host)) return null;
  return host === "localhost" || host.includes(".") ? host : null;
}

/**
 * Hosting suffixes where every subdomain belongs to somebody else. An entry authorises all its
 * subdomains (`originMatches`), so one of these as an entry lets any site hosted there load the
 * widget. A short list kept by hand, not the Public Suffix List: it only feeds a warning.
 */
export const SHARED_HOSTING_SUFFIXES: readonly string[] = [
  "github.io",
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "web.app",
  "firebaseapp.com",
  "herokuapp.com",
  "up.railway.app",
  "onrender.com",
  "fly.dev",
  "azurewebsites.net",
];

/** Whether a normalized domain is exactly one of those suffixes; a site's own subdomain of one is not. */
export const isSharedHostingSuffix = (domain: string): boolean => SHARED_HOSTING_SUFFIXES.includes(domain);

/** A domain list as the editor sends it: each entry normalized, duplicates dropped, 1 to 20 entries. */
export const domainsSchema = z
  .array(
    z.string().transform((entry, context) => {
      const domain = normalizeDomain(entry);
      if (domain === null) context.addIssue({ code: "custom", message: "invalid" });
      return domain ?? entry;
    }),
  )
  .min(1, "required")
  .max(MAX_DOMAINS, "too_many")
  .transform((domains) => [...new Set(domains)]);

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether an `Origin` header belongs to one of the appearance's domains: the entry itself or any
 * subdomain of it, never a host that merely ends with the same letters (`badexample.com`) or
 * starts with it (`example.com.evil.net`). The origin must be exactly a URL origin with scheme
 * https; the port is ignored. Plain http is for development only, and only a loopback host
 * (localhost, 127.0.0.1, [::1]) matches, and only the entry `localhost`.
 */
export function originMatches(domains: readonly string[], origin: unknown, options: { development: boolean }): boolean {
  if (typeof origin !== "string" || origin.length > 2048) return false;
  const url = URL.parse(origin);
  // `url.origin` is the serialization a browser sends: anything else (a path, credentials, "null") is not an origin.
  if (url === null || url.origin !== origin) return false;
  const host = url.hostname;
  if (url.protocol === "http:") return options.development && loopbackHosts.has(host) && domains.includes("localhost");
  if (url.protocol !== "https:") return false;
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}
