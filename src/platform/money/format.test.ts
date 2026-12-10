import { describe, expect, it } from "vitest";

import { DecimalError } from "./decimal";
import { formatMoney } from "./format";

const nbsp = "\u00A0";

describe("formatMoney", () => {
  it("keeps every digit of an amount beyond 2^53", () => {
    // 2^53 is 9007199254740992: a float could not hold these.
    expect(formatMoney("123456789012345678.125", "EUR", "es-ES")).toBe(`123.456.789.012.345.678,13${nbsp}€`);
    expect(formatMoney("123456789012345678.125", "EUR", "en-GB")).toBe("€123,456,789,012,345,678.13");
    expect(formatMoney("9007199254740993", "USD", "en-GB")).toBe("US$9,007,199,254,740,993.00");
  });

  it("rounds half away from zero to 2 decimals and always shows 2", () => {
    expect(formatMoney("2.675", "EUR", "en-GB")).toBe("€2.68");
    expect(formatMoney("-0.005", "EUR", "en-GB")).toBe("-€0.01");
    expect(formatMoney("12.3", "EUR", "en-GB")).toBe("€12.30");
    expect(formatMoney("1234.5", "USD", "es-ES")).toBe(`1234,50${nbsp}US$`);
  });

  it("keeps more decimals of a small amount when asked, never fewer than 2", () => {
    expect(formatMoney("0.0000125", "EUR", "en-GB", { maxDecimals: 6 })).toBe("€0.000013");
    expect(formatMoney("0.0368", "EUR", "en-GB", { maxDecimals: 6 })).toBe("€0.0368");
    expect(formatMoney("12.300000", "EUR", "en-GB", { maxDecimals: 6 })).toBe("€12.30");
  });

  it("never shows a negative zero", () => {
    expect(formatMoney("-0.004", "EUR", "en-GB")).toBe("€0.00");
    expect(formatMoney("-0", "EUR", "es-ES")).toBe(`0,00${nbsp}€`);
  });

  it("rejects text that is not an amount", () => {
    expect(() => formatMoney("1,5", "EUR", "en-GB")).toThrow(DecimalError);
  });
});
