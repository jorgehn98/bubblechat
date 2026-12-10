import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { DANGER_REFERENCE } from "./accent";
import { ACCENT_FORMULA, contrastRatio, deriveAccent, deriveCoat, hexToOklch, hexToRgb, mixHex, oklchToHex, rgbToOklab } from "./contrast";
import type { AccentConstants, AccentTheme } from "./contrast";

// The guarantees of DESIGN.md §4 and §11, checked against the real tokens.css:
// any change to a token or to a formula that breaks 4.5:1 fails here.
const css = readFileSync(fileURLToPath(new URL("../../styles/tokens.css", import.meta.url)), "utf8");

/** Declarations of the first rule whose selector starts at `selector`. */
function rule(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`Selector not found in tokens.css: ${selector}`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

const num = (vars: Record<string, string>, name: string) => {
  const value = Number(vars[name]);
  if (!Number.isFinite(value)) throw new Error(`${name} is not a number in tokens.css`);
  return value;
};

const scales = rule(":root {\n  /* Families");
const constants: AccentConstants = {
  split: num(scales, "--bc-k-split"),
  fillDarkMax: num(scales, "--bc-k-fill-dark-max"),
  fillLightMin: num(scales, "--bc-k-fill-light-min"),
  fillLiftFrom: num(scales, "--bc-k-fill-lift-from"),
  fillLift: num(scales, "--bc-k-fill-lift"),
  inkDarkL: num(scales, "--bc-k-ink-dark-l"),
};

const themes = {
  light: rule(':root,\n[data-theme="light"] {'),
  dark: rule('[data-theme="dark"] {'),
};
const derivatives = rule(":root,\n[data-theme],\n[data-bc-accent] {");
const widget = rule(".bc-widget,\n[data-bc-coat] {");

/** A token's value in a theme, following `var(--other)` references through the theme and the fixed scales. */
function resolve(roles: Record<string, string>, name: string): string {
  let value = roles[name] ?? scales[name];
  for (let depth = 0; value !== undefined && depth < 5; depth++) {
    const ref = /^var\((--[\w-]+)\)$/.exec(value);
    if (!ref) return value;
    value = roles[ref[1]!] ?? scales[ref[1]!];
  }
  throw new Error(`${name} does not resolve to a value in tokens.css`);
}

/**
 * The colour and share of a `-soft` mix, read from section 4: `color-mix(in oklab, var(--base) <share>, var(--bc-bg))`,
 * where the share is a percentage or a variable (the warning wash is amber in light, so it has its own base and share).
 */
function soft(state: string, roles: Record<string, string>): { base: string; share: number } {
  const m = /^color-mix\(in oklab, var\((--bc-[\w-]+)\) (\d+%|var\(--bc-[\w-]+\)), var\(--bc-bg\)\)$/.exec(derivatives[`--bc-${state}-soft`] ?? "");
  if (!m) throw new Error(`--bc-${state}-soft is no longer a color-mix with --bc-bg`);
  const share = m[2]!.startsWith("var(") ? resolve(roles, m[2]!.slice(4, -1)) : m[2]!;
  return { base: resolve(roles, m[1]!), share: Number.parseFloat(share) / 100 };
}

const ACCENTS = [
  "#0891b2", // default
  "#e11d48",
  "#FFCB00",
  "#002d44",
  "#22d3ee",
  "#7c3aed", // purple
  "#16a34a", // green
  "#ea580c", // orange
  "#808080",
  "#777777",
  "#000000",
  "#ffffff",
  // Regressions: L in (0.600, 0.601) fell into the dead band while the split was a ramp.
  "#609043",
  "#977872",
  "#678692",
  "#ba673f",
  "#898065",
  "#937b69",
  // Regressions: very saturated violets, whose fill measured 4.28:1 against the charcoal ink.
  "#b709ff",
  "#ba06ff",
  "#bd00ff",
];
// A programmatic sweep: every 15° of hue, OKLCH lightness 0.15–0.95 and three chromas.
const GRID: string[] = [];
for (let h = 0; h < 360; h += 15)
  for (let l = 0.15; l <= 0.951; l += 0.05) for (const c of [0.04, 0.12, 0.25]) GRID.push(oklchToHex({ l, c, h }));
// Dense around the split (L 0.600), and around the grey chroma gate (C 0.022).
for (let h = 0; h < 360; h += 30) {
  for (let l = 0.5995; l <= 0.60151; l += 0.0001) for (const c of [0, 0.03, 0.12]) GRID.push(oklchToHex({ l, c, h }));
  for (let c = 0.02; c <= 0.0241; c += 0.0002) for (const l of [0.53, 0.6, 0.62]) GRID.push(oklchToHex({ l, c, h }));
}
// The violets where a light fill is darkest for its lightness: L 0.60-0.64, high chroma, hues 290-330.
for (let h = 290; h <= 330; h += 2.5) for (let l = 0.6; l <= 0.64; l += 0.005) for (const c of [0.22, 0.26, 0.28, 0.3, 0.32]) GRID.push(oklchToHex({ l, c, h }));
const SWEEP = [...new Set([...ACCENTS.map((a) => a.toLowerCase()), ...GRID])];

const MIN = 4.5;
/** Non-text contrast (WCAG 1.4.11): the focus ring. */
const MIN_NON_TEXT = 3;

// Known and awaiting a decision: --bc-text-3 on the selected row of a black accent measures 4.31:1 in the light theme.
const BLACK_ON_LIGHT_TINT = "#000000";

describe.each(Object.entries(themes))("tokens.css, %s theme", (themeName, roles) => {
  const color = (name: string) => {
    const value = roles[name];
    if (!value || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name} is not a #rrggbb colour: ${value}`);
    return value;
  };
  const theme: AccentTheme = {
    bg: color("--bc-bg"),
    floor: num(roles, "--bc-k-floor"),
    textMin: num(roles, "--bc-k-text-min"),
    textMax: num(roles, "--bc-k-text-max"),
  };

  it.each(["--bc-text-1", "--bc-text-2", "--bc-text-3"])("%s reaches 4.5:1 on bg, frame and surface 2", (text) => {
    for (const surface of ["--bc-bg", "--bc-frame", "--bc-surface-2"]) {
      expect(contrastRatio(color(text), color(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(MIN);
    }
  });

  it.each(["--bc-text-1", "--bc-text-2", "--bc-text-3"])("%s reaches 4.5:1 on hover", (text) => {
    expect(contrastRatio(color(text), color("--bc-hover"))).toBeGreaterThanOrEqual(MIN);
  });

  // WCAG 1.4.11: the edge of a field, a select and the switch track identifies the control.
  it("--bc-border-control reaches 3:1 on bg, frame, surface 2 and hover", () => {
    for (const surface of ["--bc-bg", "--bc-frame", "--bc-surface-2", "--bc-hover"]) {
      expect(contrastRatio(color("--bc-border-control"), color(surface)), `control edge on ${surface}`).toBeGreaterThanOrEqual(MIN_NON_TEXT);
    }
  });

  /** The lowest contrast of the three texts on the tint of a selected row. */
  const onTint = (accent: string) => {
    const { tint } = deriveAccent(accent, theme, constants);
    return Math.min(...["--bc-text-1", "--bc-text-2", "--bc-text-3"].map((text) => contrastRatio(color(text), tint)));
  };
  const failing = themeName === "light" ? [BLACK_ON_LIGHT_TINT] : [];
  it.each(ACCENTS.filter((accent) => !failing.includes(accent)))("accent %s: texts 1 to 3 on the selected row", (accent) => {
    expect(onTint(accent)).toBeGreaterThanOrEqual(MIN);
  });
  // Turns red once the pair passes: delete it then.
  it.fails.each(failing)("accent %s: texts 1 to 3 on the selected row (known failure)", (accent) => {
    expect(onTint(accent)).toBeGreaterThanOrEqual(MIN);
  });

  it.each(ACCENTS)("accent %s: accent text on frame and surface 2, and the focus ring on every ground", (accent) => {
    const { text } = deriveAccent(accent, theme, constants);
    for (const surface of ["--bc-frame", "--bc-surface-2"]) {
      expect(contrastRatio(text, color(surface)), `accent text on ${surface}`).toBeGreaterThanOrEqual(MIN);
    }
    // The ring is --bc-focus-color, which is the accent text (checked below).
    for (const surface of ["--bc-bg", "--bc-frame", "--bc-surface-2"]) {
      expect(contrastRatio(text, color(surface)), `focus ring on ${surface}`).toBeGreaterThanOrEqual(MIN_NON_TEXT);
    }
  });

  it.each(["success", "warning", "danger"])("--bc-%s reaches 4.5:1 on the sheet", (state) => {
    expect(contrastRatio(color(`--bc-${state}`), theme.bg)).toBeGreaterThanOrEqual(MIN);
  });

  it.each(["success", "warning", "danger"])("--bc-%s reaches 4.5:1 on its -soft", (state) => {
    const { base, share } = soft(state, roles);
    expect(contrastRatio(color(`--bc-${state}`), mixHex(base, theme.bg, share))).toBeGreaterThanOrEqual(MIN);
  });

  // A warning wash that drifts toward the danger one (a brown mixed at 13 % once read salmon) makes the two states look alike.
  // Today's values are 41° / 84° of hue and 0.025 / 0.033 OKLab distance apart (light / dark); the floors are far enough
  // below that a token tweak passes, and far enough above 0 that a wash that reads as the other fails: 25° is a clearly
  // different colour name (orange against red), 0.015 is under a just-noticeable difference of about 0.02.
  it("keeps --bc-warning-soft apart from --bc-danger-soft in hue and in distance", () => {
    const wash = mixHex(soft("warning", roles).base, theme.bg, soft("warning", roles).share);
    const danger = mixHex(soft("danger", roles).base, theme.bg, soft("danger", roles).share);
    const turn = Math.abs(hexToOklch(wash).h - hexToOklch(danger).h);
    expect(Math.min(turn, 360 - turn), "hue difference in degrees").toBeGreaterThanOrEqual(25);
    const [a, b] = [rgbToOklab(hexToRgb(wash)), rgbToOklab(hexToRgb(danger))];
    expect(Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b), "OKLab distance").toBeGreaterThanOrEqual(0.015);
  });

  it.each(SWEEP)("accent %s: ink on fill and hover, and accent text on the sheet", (accent) => {
    const d = deriveAccent(accent, theme, constants);
    expect(contrastRatio(d.ink, d.fill), `ink ${d.ink} on fill ${d.fill}`).toBeGreaterThanOrEqual(MIN);
    expect(contrastRatio(d.ink, d.hover), `ink ${d.ink} on hover ${d.hover}`).toBeGreaterThanOrEqual(MIN);
    expect(contrastRatio(d.text, theme.bg), `text ${d.text} on bg ${theme.bg}`).toBeGreaterThanOrEqual(MIN);
  });
});

// tokens.css promises 6.3:1 for the warning text on its wash in the light theme (the wash is amber so it stays apart from the danger one).
it("light theme: --bc-warning reaches 6.3:1 on its -soft", () => {
  const { base, share } = soft("warning", themes.light);
  expect(contrastRatio(themes.light["--bc-warning"]!, mixHex(base, themes.light["--bc-bg"]!, share))).toBeGreaterThanOrEqual(6.3);
});

// The widget coat has no lightness floor, so its fill and ink do not depend on
// the theme; it is checked once per theme as the decision asks, same sweep.
describe.each(["light", "dark"])("widget coat, %s theme", () => {
  it.each(SWEEP)("coat %s: --w-ink on --w-fill", (coat) => {
    const d = deriveCoat(coat, constants);
    expect(contrastRatio(d.ink, d.fill), `ink ${d.ink} on fill ${d.fill}`).toBeGreaterThanOrEqual(MIN);
  });
});

describe("tokens.css and contrast.ts stay in step", () => {
  it("splits lightness with a real step, not a ramp", () => {
    for (const [name, value] of [
      ["--bc-accent-fill", derivatives["--bc-accent-fill"]],
      ["--bc-accent-ink", derivatives["--bc-accent-ink"]],
      ["--w-fill", widget["--w-fill"]],
      ["--w-ink", widget["--w-ink"]],
    ]) {
      expect(value, `${name}`).toContain("round(up");
    }
  });

  it("rings focus in the accent text", () => {
    expect(derivatives["--bc-focus-color"]).toBe("var(--bc-accent-text)");
  });

  it("keeps the literals deriveAccent mirrors", () => {
    expect(derivatives["--bc-accent-fill"]).toContain(`(c - ${ACCENT_FORMULA.greyChroma}) * 1000`);
    expect(derivatives["--bc-accent-text"]).toContain(`${ACCENT_FORMULA.textChromaMax}) h`);
    expect(derivatives["--bc-accent-hover"]).toBe(
      `color-mix(in oklab, var(--bc-accent-fill) ${ACCENT_FORMULA.hoverFill * 100}%, var(--bc-accent-anti))`,
    );
    expect(derivatives["--bc-accent-tint"]).toBe(
      `color-mix(in oklab, var(--bc-accent-fill) ${ACCENT_FORMULA.tintFill * 100}%, var(--bc-bg))`,
    );
  });

  it("precomputes the no-relative-colour fallback from the default accent", () => {
    const fallbackStart = css.indexOf("@supports not (color: oklch(from red calc(round(up,");
    expect(fallbackStart, "the fallback block").toBeGreaterThan(-1);
    const fallback = css.slice(fallbackStart);
    const defaultAccent = rule(":root {\n  /* Panel accent")["--bc-accent"]!;
    for (const [name, roles, selector] of [
      ["light", themes.light, ':root,\n  [data-theme="light"],'],
      ["dark", themes.dark, '[data-theme="dark"],\n  [data-theme="dark"][data-bc-accent],'],
    ] as const) {
      const start = fallback.indexOf(selector);
      const body = fallback.slice(fallback.indexOf("{", start) + 1, fallback.indexOf("}", start));
      const written = Object.fromEntries([...body.matchAll(/--bc-accent-(\w+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
      const theme = {
        bg: roles["--bc-bg"]!,
        floor: num(roles, "--bc-k-floor"),
        textMin: num(roles, "--bc-k-text-min"),
        textMax: num(roles, "--bc-k-text-max"),
      };
      expect(written, `${name} fallback`).toEqual(deriveAccent(defaultAccent, theme, constants));
    }
  });

  it("uses the light danger colour as the danger-hue reference", () => {
    expect(themes.light["--bc-danger"]).toBe(DANGER_REFERENCE);
  });
});