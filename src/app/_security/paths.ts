// Panel routes reachable without a session cookie (/locale: the language switch of the login page).
const publicPaths = new Set(["/login", "/source", "/locale"]);

export function isPublicPanelPath(pathname: string): boolean {
  return publicPaths.has(pathname);
}

/**
 * Returns `value` when it is a path on this origin, or null. Rejects protocol-relative
 * forms ("//host", "/\host") and control characters, which browsers strip before parsing
 * ("/\t/host" becomes "//host"), so a redirect to the result can never leave the instance.
 */
export function safeNextPath(value: string): string | null {
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  // oxlint-disable-next-line no-control-regex -- control characters are what this rejects
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}