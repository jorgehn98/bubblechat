import { describe, expect, it } from "vitest";
import styles from "virtual:bubblechat-styles";
import { compactCss, toShadowTokens } from "./shadow-css";

describe("toShadowTokens", () => {
  it("moves root declarations to the shadow host and drops comments", () => {
    const css = `/* scale */
:root,
[data-theme="light"] {
  --bc-space-1: 4px; /* base */
  --bc-ease: cubic-bezier(0.16, 1, 0.3, 1);
}
@media (prefers-reduced-motion: reduce) {
  :root { --bc-dur-ui: 0.01ms; }
}`;

    expect(toShadowTokens(css)).toBe(
      ':host, [data-theme="light"]{--bc-space-1: 4px;--bc-ease: cubic-bezier(0.16, 1, 0.3, 1);}' +
        "@media (prefers-reduced-motion: reduce){:host{--bc-dur-ui: 0.01ms;}}",
    );
  });

  it("leaves no root scope or comment in the shipped styles and keeps the coat derivation", () => {
    const css = styles;

    expect(css).not.toContain(":root");
    expect(css).not.toContain("/*");
    expect(css).toContain(".bc-widget, [data-bc-coat]{--w-accent: var(--bc-widget-accent, var(--bc-text-1));");
    expect(css).toContain("--w-fill: oklch(from var(--w-accent) calc(");
  });
});

describe("compactCss", () => {
  it("keeps spaces that carry meaning inside values", () => {
    expect(compactCss(".a {\n  width: calc(100% - var(--x));\n}\n")).toBe(".a{width: calc(100% - var(--x));}");
  });
});
