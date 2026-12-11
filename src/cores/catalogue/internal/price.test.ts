import { describe, expect, it } from "vitest";

import { parsePrice } from "./price";

describe("parsePrice", () => {
  it("reads the shapes shops type a price in", () => {
    expect(parsePrice("12,50 €")).toBe(12.5);
    expect(parsePrice("12.50")).toBe(12.5);
    expect(parsePrice("12,50 € IVA incl.")).toBe(12.5);
    expect(parsePrice("PVP 12,50€")).toBe(12.5);
    expect(parsePrice("€12.50")).toBe(12.5);
    expect(parsePrice("12.50 EUR")).toBe(12.5);
    expect(parsePrice("9")).toBe(9);
  });

  it("tells thousands from decimals", () => {
    expect(parsePrice("1.234,56 €")).toBe(1234.56);
    expect(parsePrice("1,234.56")).toBe(1234.56);
    expect(parsePrice("1.234 €")).toBe(1234);
    expect(parsePrice("1 234,5 €")).toBe(1234.5);
    expect(parsePrice("2.500.000")).toBe(2_500_000);
    expect(parsePrice("0,500")).toBe(0.5);
    expect(parsePrice("12,5")).toBe(12.5);
  });

  it("takes the amount next to a currency when the text has other numbers", () => {
    expect(parsePrice("IVA 21 %: 12,50 €")).toBe(12.5);
    expect(parsePrice("Pack de 3 por 10 euros")).toBe(10);
    expect(parsePrice("Desde 49,90")).toBe(49.9);
  });

  it("has no price when the text holds no number", () => {
    expect(parsePrice("Consultar")).toBeNull();
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("€")).toBeNull();
  });
});