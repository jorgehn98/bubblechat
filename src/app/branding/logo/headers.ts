/**
 * Headers of the logo response. The bytes are an admin upload: the type is the one the
 * core checked against them, nosniff keeps the browser to it, and the sandboxed CSP
 * neutralises the file if it is ever opened as a document. Only a URL that names the
 * current version (`?v=`, which changes with every upload) may be cached for good.
 */
export function logoHeaders(type: string, currentVersion: boolean): Record<string, string> {
  return {
    "Content-Type": type,
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": currentVersion ? "public, max-age=31536000, immutable" : "public, max-age=60",
  };
}