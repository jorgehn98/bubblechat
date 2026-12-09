// Panel routes reachable without a session cookie (/locale: the language switch of the login page).
const publicPaths = new Set(["/login", "/source", "/locale"]);

export function isPublicPanelPath(pathname: string): boolean {
  return publicPaths.has(pathname);
}

/**
 * Returns `value` when it is a path on this origin, or null. Rejects protocol-relative
 * forms ("//host", "/\host") and control characters, which browsers strip before parsing
 * ("/\t/host" becomes "//host"), so a redirect to the result can never leave the instance.
 * Only printable ASCII passes: our own links are percent-encoded, and a raw space or
 * non-ASCII character would reach a Location header in a form each layer may read differently.
 */
export function safeNextPath(value: string): string | null {
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (!/^[\x21-\x7e]*$/.test(value) || value.includes("\\")) return null;
  return value;
}