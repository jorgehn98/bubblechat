// Control characters, whitespace and backslashes: browsers treat "/\\host"
// like "//host", and trimmed whitespace would hide what the URL really is.
// oxlint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u0020\u007f\\]/;

/**
 * The only door for an instance-provided image URL (the white-label logo).
 * Accepts a same-origin path ("/…", not "//…") or an `https:` URL without
 * credentials; anything else (javascript:, data:, http:, protocol-relative…)
 * returns null and the caller falls back to the default mark.
 */
export function parseImageUrl(input: unknown): string | null {
  if (typeof input !== "string" || input === "" || UNSAFE.test(input)) return null;
  if (input.startsWith("/")) return input.startsWith("//") ? null : input;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  return url.href;
}
