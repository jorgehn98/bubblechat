// Pure colour maths for the white-label accent. It mirrors, in TypeScript, the
// `oklch(from …)` and `color-mix(in oklab, …)` formulas of tokens.css section 4
// so tests can prove the contrast guarantees and the no-relative-colour
// fallback can be precomputed. It never runs in the browser: the panel derives
// its colours in CSS.

/** sRGB channels, gamma-encoded, nominally 0–1 (may fall outside before clipping). */
export type Rgb = readonly [number, number, number];
export type OkLab = { readonly l: number; readonly a: number; readonly b: number };
export type OkLch = { readonly l: number; readonly c: number; readonly h: number };

const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

/** `#rrggbb` → sRGB 0–1. Throws on anything else: callers validate first. */
export function hexToRgb(hex: string): Rgb {
  const m = HEX.exec(hex);
  if (!m) throw new Error(`Not a #rrggbb colour: ${hex}`);
  return [Number.parseInt(m[1]!, 16) / 255, Number.parseInt(m[2]!, 16) / 255, Number.parseInt(m[3]!, 16) / 255];
}

/** sRGB → `#rrggbb`, clipping each channel to the sRGB gamut (what an sRGB screen shows). */
export function rgbToHex(rgb: Rgb): string {
  return `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

const toLinear = (v: number) => (Math.abs(v) <= 0.04045 ? v / 12.92 : Math.sign(v) * ((Math.abs(v) + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) =>
  Math.abs(v) <= 0.0031308 ? v * 12.92 : Math.sign(v) * (1.055 * Math.abs(v) ** (1 / 2.4) - 0.055);

// Björn Ottosson's OKLab matrices (the ones CSS Color 4 is built on).
export function rgbToOklab(rgb: Rgb): OkLab {
  const [r, g, b] = rgb.map(toLinear) as unknown as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** OKLab → sRGB without clipping (out-of-gamut channels stay outside 0–1). */
export function oklabToRgb({ l: L, a, b }: OkLab): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

export function oklabToOklch({ l, a, b }: OkLab): OkLch {
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return { l, c: Math.hypot(a, b), h: h < 0 ? h + 360 : h };
}

export function oklchToOklab({ l, c, h }: OkLch): OkLab {
  const r = (h * Math.PI) / 180;
  return { l, a: c * Math.cos(r), b: c * Math.sin(r) };
}

export const hexToOklch = (hex: string): OkLch => oklabToOklch(rgbToOklab(hexToRgb(hex)));
/** OKLCH → `#rrggbb`, clipped to sRGB. */
export const oklchToHex = (lch: OkLch): string => rgbToHex(oklabToRgb(oklchToOklab(lch)));

/** `color-mix(in oklab, a p, b)` with opaque colours: a linear blend of the OKLab coordinates. */
export function mixOklab(a: OkLab, b: OkLab, pA: number): OkLab {
  return { l: a.l * pA + b.l * (1 - pA), a: a.a * pA + b.a * (1 - pA), b: a.b * pA + b.b * (1 - pA) };
}

/** WCAG 2 relative luminance of a `#rrggbb` colour. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as unknown as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two `#rrggbb` colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Theme-dependent inputs of the derivation (tokens.css section 3). */
export type AccentTheme = {
  /** The sheet, `--bc-bg`, as `#rrggbb`. */
  bg: string;
  floor: number; // --bc-k-floor
  textMin: number; // --bc-k-text-min
  textMax: number; // --bc-k-text-max
};

/** Fixed derivation constants (tokens.css section 2). */
export type AccentConstants = {
  split: number; // --bc-k-split
  fillDarkMax: number; // --bc-k-fill-dark-max
  fillLightMin: number; // --bc-k-fill-light-min
  fillLiftFrom: number; // --bc-k-fill-lift-from
  fillLift: number; // --bc-k-fill-lift
  inkDarkL: number; // --bc-k-ink-dark-l
  tintMin: number; // --bc-k-tint-min
};

export type DerivedAccent = { fill: string; ink: string; hover: string; text: string; tint: string };

// CSS `clamp(min, v, max)`: min wins when it exceeds max.
const clamp = (min: number, v: number, max: number) => Math.max(min, Math.min(v, max));
// `round(up, clamp(0, x * 1000, 1), 1)`: the true 0/1 step tokens.css uses as
// an if for the lightness split (round up = ceil for these non-negative values).
const step = (x: number) => Math.ceil(clamp(0, x * 1000, 1));
// `c * clamp(0, (c - 0.022) * 1000, 1)`: greys are forced to chroma 0. Still a
// ramp in tokens.css: it only scales chroma, and the sweep shows that is harmless.
const gateChroma = (c: number) => c * clamp(0, (c - 0.022) * 1000, 1);
// Literals copied from tokens.css section 4; the contrast test checks they are still there.
export const ACCENT_FORMULA = { greyChroma: 0.022, textChromaMax: 0.14, hoverFill: 0.84, tintFill: 0.12 } as const;

/**
 * Mirrors tokens.css section 4 exactly: `--bc-accent-fill`, `-ink`, `-hover`,
 * `-text` and `-tint` for one accent in one theme. Returns sRGB hex, clipped
 * the way an sRGB screen shows them.
 */
export function deriveAccent(hex: string, theme: AccentTheme, k: AccentConstants): DerivedAccent {
  const { l, c, h } = hexToOklch(hex);
  const fill = fillFor({ l, c, h }, theme.floor, k);
  const ink = inkFor(fill, k);
  const anti: OkLch = { l: 1 - ink.l, c: 0, h: 0 };
  const hover = mixOklab(oklchToOklab(fill), oklchToOklab(anti), ACCENT_FORMULA.hoverFill);
  const text: OkLch = {
    l: clamp(theme.textMin, l, theme.textMax),
    c: Math.min(gateChroma(c), ACCENT_FORMULA.textChromaMax),
    h,
  };
  const tint = mixOklab(oklchToOklab({ ...fill, l: Math.max(fill.l, k.tintMin) }), rgbToOklab(hexToRgb(theme.bg)), ACCENT_FORMULA.tintFill);
  return {
    fill: oklchToHex(fill),
    ink: oklchToHex(ink),
    hover: rgbToHex(oklabToRgb(hover)),
    text: oklchToHex(text),
    tint: rgbToHex(oklabToRgb(tint)),
  };
}

// Shared by the panel accent and the widget coat; the widget has no floor.
function fillFor({ l, c, h }: OkLch, floor: number, k: AccentConstants): OkLch {
  const s = step(l - k.split);
  const lightMin = k.fillLightMin + k.fillLift * Math.max(0, c - k.fillLiftFrom);
  return { l: Math.max(floor, s * Math.max(l, lightMin) + (1 - s) * Math.min(l, k.fillDarkMax)), c: gateChroma(c), h };
}

function inkFor(fill: OkLch, k: AccentConstants): OkLch {
  return { l: 1 - step(fill.l - k.split) * (1 - k.inkDarkL), c: 0, h: 0 };
}

/**
 * Mirrors tokens.css section 5: `--w-fill` and `--w-ink` for a bot's coat.
 * Same formulas as the panel accent without the lightness floor, so it does
 * not depend on the theme.
 */
export function deriveCoat(hex: string, k: AccentConstants): { fill: string; ink: string } {
  const fill = fillFor(hexToOklch(hex), 0, k);
  return { fill: oklchToHex(fill), ink: oklchToHex(inkFor(fill, k)) };
}

/** `color-mix(in oklab, fg p, bg)` for two `#rrggbb` colours, clipped to sRGB. */
export function mixHex(fg: string, bg: string, pFg: number): string {
  return rgbToHex(oklabToRgb(mixOklab(rgbToOklab(hexToRgb(fg)), rgbToOklab(hexToRgb(bg)), pFg)));
}