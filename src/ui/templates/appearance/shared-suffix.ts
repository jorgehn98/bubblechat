/**
 * The shared hosting suffix a domain entry would open to strangers, if any: an entry authorises all its
 * subdomains, so it is the suffix itself or something broader (`railway.app` covers every
 * `*.up.railway.app`). A site's own subdomain of a suffix is not one. The list is the core's, passed in.
 */
export function coveredSharedSuffix(domain: string, suffixes: readonly string[]): string | undefined {
  return suffixes.find((suffix) => suffix === domain || suffix.endsWith(`.${domain}`));
}
