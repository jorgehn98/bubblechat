// Turns stylesheets into the single <style> string of the widget's shadow root.
// Runs at build time (vite plugin in widget/vite.config.ts) and in tests.

/** Drops comments and collapses whitespace; the CSS ships inside the bundle as a string. */
export function compactCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};])\s*/g, "$1")
    .trim();
}

/**
 * Rescopes the canonical tokens (src/styles/tokens.css) from the page root to the
 * shadow host, so the widget reads the same values without leaking them to the page.
 */
export function toShadowTokens(tokens: string): string {
  return compactCss(tokens).replace(/:root\b/g, ":host");
}
