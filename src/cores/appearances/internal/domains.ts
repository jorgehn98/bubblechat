import { z } from "zod";

import { normalizeDomain } from "@/platform/validation";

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

/** A domain list as the editor sends it: each entry normalized, duplicates dropped, at least one entry and no upper limit. */
export const domainsSchema = z
  .array(
    z.string().transform((entry, context) => {
      const domain = normalizeDomain(entry);
      if (domain === null) context.addIssue({ code: "custom", message: "invalid" });
      return domain ?? entry;
    }),
  )
  .min(1, "required")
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
