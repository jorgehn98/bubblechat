import type { CSSProperties } from "react";

import { hexToOklch } from "./contrast";

const STRICT_HEX = /^#[0-9a-f]{6}$/i;

/**
 * The only door for a colour that ends up in a `style` attribute (the instance
 * accent and every client coat). Strict `#RRGGBB`, returned lowercase; anything
 * else (3 digits, names, `rgb()`, `var(`, `url(`, `;`, whitespace, non-strings)
 * is rejected, so no caller can smuggle CSS into a declaration.
 */
export function parseHexColor(input: unknown): string | null {
  return typeof input === "string" && STRICT_HEX.test(input) ? input.toLowerCase() : null;
}

/** `style` for a white-label scope: sets `--bc-accent` only when the colour is valid. */
export function accentStyle(hex: unknown): CSSProperties {
  const color = parseHexColor(hex);
  return color ? ({ "--bc-accent": color } as CSSProperties) : {};
}

/** Light-theme `--bc-danger` in tokens.css; the contrast test fails if they drift apart. */
export const DANGER_REFERENCE = "#b91c1c";
const HUE_WINDOW = 25;
// Error red sits near chroma 0.19 (light) and 0.15 (dark). Below ~0.10 a colour
// reads as a dusty rose or brown rather than a signal red, so the primary
// button and an error stop being confusable; at or above it, they are.
const CHROMA_THRESHOLD = 0.1;

/**
 * True when an accent would be mistaken for the error red (DESIGN.md §9):
 * its OKLCH hue is within ~25° of the danger hue and its chroma is high.
 * Settings use it to warn; it never blocks the choice.
 */
export function isNearDangerHue(hex: unknown): boolean {
  const color = parseHexColor(hex);
  if (!color) return false;
  const accent = hexToOklch(color);
  if (accent.c < CHROMA_THRESHOLD) return false;
  const diff = Math.abs(accent.h - hexToOklch(DANGER_REFERENCE).h) % 360;
  return Math.min(diff, 360 - diff) <= HUE_WINDOW;
}