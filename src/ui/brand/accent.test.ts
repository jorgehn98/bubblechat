import { describe, expect, it } from "vitest";

import { accentStyle, DANGER_REFERENCE, isNearDangerHue, parseHexColor } from "./accent";
import { hexToOklch, oklchToHex } from "./contrast";

describe("parseHexColor", () => {
  it.each([
    ["#0891b2", "#0891b2"],
    ["#FFCB00", "#ffcb00"],
    ["#002D44", "#002d44"],
  ])("accepts strict #RRGGBB %s", (input, expected) => {
    expect(parseHexColor(input)).toBe(expected);
  });

  it.each([
    "#fff",
    "#ffff",
    "#1234567",
    "0891b2",
    "red",
    "transparent",
    "rgb(1, 2, 3)",
    "oklch(0.5 0.1 200)",
    "var(--bc-danger)",
    "url(https://evil.example/x.png)",
    "#0891b2;background:url(x)",
    "#0891b2; --bc-text-1: red",
    " #0891b2",
    "#0891b2 ",
    "#0891b2\n",
    "#08 91b2",
    "#gggggg",
    "#0891b2!important",
    "expression(alert(1))",
    "",
    null,
    undefined,
    0x0891b2,
    ["#0891b2"],
    { toString: () => "#0891b2" },
  ])("rejects %j", (input) => {
    expect(parseHexColor(input)).toBeNull();
  });
});

describe("accentStyle", () => {
  it("sets --bc-accent only for a valid colour", () => {
    expect(accentStyle("#E11D48")).toEqual({ "--bc-accent": "#e11d48" });
    expect(accentStyle("#e11d48;color:red")).toEqual({});
    expect(accentStyle(undefined)).toEqual({});
  });
});

describe("isNearDangerHue", () => {
  it.each([
    ["#e11d48", true], // saturated rose, a few degrees from the error red
    ["#dc2626", true],
    ["#0891b2", false],
    ["#ffcb00", false],
    ["#ea580c", true], // red-orange, 14° from the error hue: confusable
    ["#db2777", false], // pink, 27° away
    ["#f59e0b", false], // amber, 43° away
    ["#9f7a7a", false], // dusty rose: right hue, low chroma
    ["not-a-colour", false],
  ])("%s → %s", (hex, expected) => {
    expect(isNearDangerHue(hex)).toBe(expected);
  });
});
describe("isNearDangerHue at its limits", () => {
  const danger = hexToOklch(DANGER_REFERENCE).h;
  const at = (offset: number, c: number) => oklchToHex({ l: 0.6, c, h: (danger + offset + 360) % 360 });
  /** Degrees from the danger hue, signed, the short way round. */
  const offsetOf = (h: number) => ((h - danger + 540) % 360) - 180;

  // The window is 25° and the chroma threshold 0.10: each case keeps over 1° or 0.005 from the edge it
  // probes, checked on the rounded hex so that rounding cannot move it across.
  it.each([
    [23, 0.13, true],
    [-23, 0.13, true],
    [27, 0.13, false],
    [-27, 0.13, false],
    [0, 0.107, true],
    [0, 0.093, false],
  ])("%d° from the error hue at chroma %d → %s", (offset, chroma, expected) => {
    const hex = at(offset, chroma);
    const built = hexToOklch(hex);
    expect(Math.abs(offsetOf(built.h) - offset)).toBeLessThan(1);
    expect(Math.abs(built.c - chroma)).toBeLessThan(0.002);
    expect(isNearDangerHue(hex)).toBe(expected);
  });

  it("measures across 0°/360° the short way round", () => {
    const hex = at(-33, 0.15);
    expect(hexToOklch(hex).h).toBeGreaterThan(180);
    expect(isNearDangerHue(hex)).toBe(false);
  });

  it("never warns for a grey", () => {
    const hex = at(0, 0);
    expect(hexToOklch(hex).c).toBeLessThan(0.005);
    expect(isNearDangerHue(hex)).toBe(false);
  });
});
