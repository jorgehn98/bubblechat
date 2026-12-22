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
    expect(parsePrice("1\u00a0234,5 €")).toBe(1234.5);
    expect(parsePrice("1\u202f234,5 €")).toBe(1234.5);
    expect(parsePrice("1'250.00")).toBe(1250);
    expect(parsePrice("2.500.000")).toBe(2_500_000);
    expect(parsePrice("0,500")).toBe(0.5);
    expect(parsePrice("12,5")).toBe(12.5);
  });

  it("reads the decimals of a database column written out whole, four or six of them", () => {
    expect(parsePrice("34.000000")).toBe(34);
    expect(parsePrice("34,000000")).toBe(34);
    expect(parsePrice("12.9900")).toBe(12.99);
    expect(parsePrice("5.5000")).toBe(5.5);
    expect(parsePrice("1299.0000")).toBe(1299);
    expect(parsePrice("0.990000")).toBe(0.99);
    expect(parsePrice("1,234.500000")).toBe(1234.5);
    expect(parsePrice("19.990000 EUR")).toBe(19.99);
  });

  it("reads an amount without its zero at the start of the cell or right after a currency sign", () => {
    expect(parsePrice(".50")).toBe(0.5);
    expect(parsePrice(",500 €")).toBe(0.5);
    expect(parsePrice("$.99")).toBe(0.99);
    // Elsewhere, or before more digits than cents have, the separator is the end of an abbreviation.
    expect(parsePrice("$.1500")).toBe(1500);
    expect(parsePrice("$.500")).toBe(500);
    expect(parsePrice("S/.12.50")).toBe(12.5);
    expect(parsePrice("PVP.12,50")).toBe(12.5);
  });

  it("takes the amount next to a currency when the text has other numbers", () => {
    expect(parsePrice("IVA 21 %: 12,50 €")).toBe(12.5);
    expect(parsePrice("Pack de 3 por 10 euros")).toBe(10);
    expect(parsePrice("Desde 49,90")).toBe(49.9);
  });

  it("never takes a plain space as a thousands separator", () => {
    expect(parsePrice("Pack 2 120,00 €")).toBe(120);
    expect(parsePrice("1 234,5 €")).toBe(234.5);
  });

  it("reads a range or a before-and-now price as its first amount with a currency", () => {
    expect(parsePrice("10-20 €")).toBe(10);
    expect(parsePrice("Desde 10 € hasta 20 €")).toBe(10);
    expect(parsePrice("Antes 20 € ahora 15 €")).toBe(20);
  });

  it("has no price when the text holds no number", () => {
    expect(parsePrice("Consultar")).toBeNull();
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("€")).toBeNull();
  });
});