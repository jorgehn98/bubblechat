/** Request header that carries the per-request nonce from the proxy to the render. */
export const NONCE_HEADER = "x-nonce";

/**
 * Content-Security-Policy of the panel for one request. `nonce` must be fresh per request.
 *
 * - `script-src` trusts only scripts that carry the nonce ('strict-dynamic' lets them load
 *   their chunks); Next.js stamps the nonce on its own scripts during rendering.
 * - `style-src-attr 'unsafe-inline'`: the UI kit sets the white-label accent and some sizes
 *   through `style` attributes, which cannot carry a nonce; every value is validated first.
 *   `<style>` and stylesheet `<link>` elements still need the nonce or 'self', stated in
 *   `style-src-elem` too so that it never falls back to a looser `style-src`.
 * - `img-src 'self'`: the logo is served by /branding/logo; nothing uses data: or blob: images. Only the «Probar» page
 *   (`remoteImages`) adds `https:`: the real widget loads there the pictures of the bot's hosts (BOT-D15), and it is the
 *   widget that keeps to those hosts, since the proxy does not read the database.
 * - `upgrade-insecure-requests` only behind https: on a local http instance it would break
 *   every resource.
 * - Development adds 'unsafe-eval' (React debugging) and inline styles (hot reload), as the
 *   Next.js CSP guide does.
 */
export function buildPanelCsp(nonce: string, { dev, https, remoteImages = false }: { dev: boolean; https: boolean; remoteImages?: boolean }): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    dev ? "style-src-elem 'self' 'unsafe-inline'" : `style-src-elem 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    remoteImages ? "img-src 'self' https:" : "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (https) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}