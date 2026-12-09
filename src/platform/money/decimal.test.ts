import { describe, expect, it } from "vitest";

import { DecimalError, add, compare, div, isDecimal, mul, round, sub, sum } from "./decimal";

const nines30 = "9".repeat(30);

// A type guard would make `text` `never` in the false branch, and `text.length` would not compile.
const lengthOfNonDecimal = (text: string) => (isDecimal(text) ? 0 : text.length);

describe("add and sub", () => {
  it.each([
    ["0.1", "0.2", "0.3"],
    ["-0.5", "-0.25", "-0.75"],
    ["-1.5", "1.5", "0"],
    ["1", "-0.000000000001", "0.999999999999"],
    ["999999999999.999999999999", "0.000000000001", "1000000000000"],
    ["007.50", "2.5", "10"],
    ["-0", "0.0", "0"],
    ["0.000000000001", "0.000000000001", "0.000000000002"],
    ["-12.34", "0.04", "-12.3"],
  ])("add(%s, %s) = %s", (a, b, expected) => {
    expect(add(a, b)).toBe(expected);
  });

  it.each([
    ["1", "2", "-1"],
    ["0.3", "0.1", "0.2"],
    ["1000", "0.001", "999.999"],
    ["-5", "-5", "0"],
    ["0", "0.000", "0"],
    ["0", "0.5", "-0.5"],
    ["-0.1", "0.2", "-0.3"],
    ["1.000000000000", "0.000000000001", "0.999999999999"],
  ])("sub(%s, %s) = %s", (a, b, expected) => {
    expect(sub(a, b)).toBe(expected);
  });

  it("adds at the largest size and rejects a result beyond it", () => {
    expect(add(nines30, "0")).toBe(nines30);
    expect(add(`-${nines30}`, "-0.5")).toBe(`-${nines30}.5`);
    expect(() => add(nines30, "1")).toThrow(DecimalError);
    expect(() => sub(`-${nines30}`, "1")).toThrow(DecimalError);
  });
});

describe("mul", () => {
  it.each([
    ["0.1", "0.2", "0.02"],
    ["-1.5", "2", "-3"],
    ["-1.5", "-2", "3"],
    ["0", "-5.5", "0"],
    ["123456789.123456789", "1000", "123456789123.456789"],
    ["0.333333333333", "3", "0.999999999999"],
    ["1.000000000001", "1.000000000001", "1.000000000002"],
    // exact product 5e-13 and 4e-13: the 12th decimal rounds half away from zero
    ["0.000001", "0.0000005", "0.000000000001"],
    ["-0.000001", "0.0000005", "-0.000000000001"],
    ["0.000001", "0.0000004", "0"],
    ["0.000001", "-0.0000004", "0"],
    ["1.5", "0.000000000001", "0.000000000002"],
  ])("mul(%s, %s) = %s", (a, b, expected) => {
    expect(mul(a, b)).toBe(expected);
  });

  it("rejects a product beyond the largest size", () => {
    expect(() => mul(nines30, "10")).toThrow(DecimalError);
    expect(() => mul(`-${nines30}`, "1.000000000001")).toThrow(DecimalError);
    expect(mul(nines30, "1")).toBe(nines30);
  });
});

describe("div", () => {
  it.each([
    ["1", "3", 2, "0.33"],
    ["2", "3", 2, "0.67"],
    ["-1", "3", 2, "-0.33"],
    ["-2", "3", 2, "-0.67"],
    ["1", "-3", 2, "-0.33"],
    ["-2", "-3", 2, "0.67"],
    ["1", "3", 12, "0.333333333333"],
    ["2", "3", 12, "0.666666666667"],
    ["5", "3", 12, "1.666666666667"],
    ["2", "3", 0, "1"],
    ["1", "2", 0, "1"],
    ["-1", "2", 0, "-1"],
    ["1", "8", 2, "0.13"],
    ["-1", "8", 2, "-0.13"],
    ["2", "-3", 2, "-0.67"],
    ["1", "-8", 2, "-0.13"],
    ["-1", "-8", 2, "0.13"],
    ["10", "4", 1, "2.5"],
    ["10", "4", 0, "3"],
    ["0", "5", 2, "0"],
    ["0.001", "3", 2, "0"],
    ["-0.001", "3", 2, "0"],
    ["100000000000000000000000000000", "3", 12, "33333333333333333333333333333.333333333333"],
  ])("div(%s, %s, %i) = %s", (a, b, scale, expected) => {
    expect(div(a, b, scale)).toBe(expected);
  });

  it("rejects a quotient beyond the largest size", () => {
    expect(() => div(nines30, "0.5", 2)).toThrow(DecimalError);
    expect(() => div(`-${nines30}`, "0.000000000001", 0)).toThrow(DecimalError);
    expect(div(nines30, "1", 12)).toBe(nines30);
  });

  it("throws on division by zero, whatever its spelling", () => {
    expect(() => div("1", "0", 2)).toThrow(DecimalError);
    expect(() => div("1", "-0.000", 2)).toThrow(DecimalError);
  });

  it.each([-1, 13, 1.5, Number.NaN])("rejects scale %s", (scale) => {
    expect(() => div("1", "3", scale)).toThrow(DecimalError);
  });
});

describe("round", () => {
  it.each([
    ["2.675", 2, "2.68"],
    ["0.005", 2, "0.01"],
    ["-0.005", 2, "-0.01"],
    ["0.004", 2, "0.00"],
    ["-0.004", 2, "0.00"],
    ["12.3", 2, "12.30"],
    ["0", 2, "0.00"],
    ["-0", 2, "0.00"],
    ["1.5", 0, "2"],
    ["-1.5", 0, "-2"],
    ["0.5", 0, "1"],
    ["-0.4", 0, "0"],
    ["1.2345", 3, "1.235"],
    ["-1.2345", 3, "-1.235"],
    ["999.995", 2, "1000.00"],
    ["-999.995", 2, "-1000.00"],
    ["0.000000000001", 11, "0.00000000000"],
    ["0.000000000005", 11, "0.00000000001"],
    ["-0.000000000005", 11, "-0.00000000001"],
    ["0.123456789012", 12, "0.123456789012"],
    ["5", 12, "5.000000000000"],
    ["007.1", 1, "7.1"],
  ])("round(%s, %i) = %s", (a, decimals, expected) => {
    expect(round(a, decimals)).toBe(expected);
  });

  it.each([-1, 13, 0.5, Number.NaN])("rejects decimals %s", (decimals) => {
    expect(() => round("1", decimals)).toThrow(DecimalError);
  });

  it("applies the largest size to the rounded result: rounding up may not carry into a 31st digit", () => {
    expect(() => round(`${nines30}.999999999999`, 2)).toThrow(DecimalError);
    expect(() => round(`-${nines30}.995`, 2)).toThrow(DecimalError);
    expect(() => round(`${nines30}.5`, 0)).toThrow(DecimalError);
    // Just under the carry it still fits.
    expect(round(`${nines30}.994999999999`, 2)).toBe(`${nines30}.99`);
    expect(round(`-${nines30}.4`, 0)).toBe(`-${nines30}`);
  });
});

describe("sum", () => {
  it("sums many values exactly", () => {
    expect(sum(Array.from({ length: 1000 }, () => "0.1"))).toBe("100");
    expect(sum(Array.from({ length: 10_000 }, () => "0.01"))).toBe("100");
    expect(sum(Array.from({ length: 3 }, () => "0.000000000001"))).toBe("0.000000000003");
  });

  it("handles empty, mixed signs and cancellation", () => {
    expect(sum([])).toBe("0");
    expect(sum(["0.1", "0.2", "0.3"])).toBe("0.6");
    expect(sum(["5", "-7.25", "2.25"])).toBe("0");
    expect(sum(["-0.5", "-0.25"])).toBe("-0.75");
  });

  it("rejects an invalid value or a total beyond the largest size", () => {
    expect(() => sum(["1", "x"])).toThrow(DecimalError);
    expect(() => sum([nines30, nines30])).toThrow(DecimalError);
  });
});

describe("compare", () => {
  it.each([
    ["1", "1.0", 0],
    ["-0", "0", 0],
    ["0.1", "0.09", 1],
    ["-1", "-2", 1],
    ["1", "2", -1],
    ["10", "9.999999999999", 1],
    ["-0.5", "0.5", -1],
    ["0.000000000001", "0", 1],
  ])("compare(%s, %s) = %i", (a, b, expected) => {
    expect(compare(a, b)).toBe(expected);
  });
});

describe("decimal text", () => {
  it.each([
    "0", "-0", "7", "-7", "0.5", "-0.5", "007", "00.50", "123456789012345678.123456789012", "1.000000000000", nines30, `-${nines30}.999999999999`, "000000000000000000000000000000000001",
  ])("accepts %s", (text) => {
    expect(isDecimal(text)).toBe(true);
    expect(() => add(text, "0")).not.toThrow();
  });

  it.each([
    "", " ", " 1", "1 ", "1\n", "+1", "1e3", "1E3", ".5", "5.", "-.5", "-", "--1", "1.2.3", "1,5", "0x10", "Infinity", "NaN", "١٢", "1_000",
    "0.1234567890123", `1${"0".repeat(30)}`,
  ])("rejects %j", (text) => {
    expect(isDecimal(text)).toBe(false);
    expect(() => add(text, "0")).toThrow(DecimalError);
    expect(() => add("0", text)).toThrow(DecimalError);
    expect(() => compare(text, "0")).toThrow(DecimalError);
  });

  it("limits the decimals a caller accepts", () => {
    expect(isDecimal("12.34", { maxDecimals: 2 })).toBe(true);
    expect(isDecimal("12", { maxDecimals: 2 })).toBe(true);
    expect(isDecimal("12.345", { maxDecimals: 2 })).toBe(false);
    expect(isDecimal("12.0", { maxDecimals: 0 })).toBe(false);
    expect(isDecimal("12", { maxDecimals: 0 })).toBe(true);
    expect(isDecimal("1", { maxDecimals: 13 })).toBe(false);
    // The decimals as written count: a trailing zero is a decimal.
    expect(isDecimal("12.300", { maxDecimals: 2 })).toBe(false);
    expect(isDecimal("12.30", { maxDecimals: 2 })).toBe(true);
  });

  it("refuses text too long to be an amount before parsing it", () => {
    // A sign, 30 integer digits, the point and 12 decimals are 44 characters; leading zeros fit up to 64.
    expect(isDecimal(`${"0".repeat(63)}1`)).toBe(true);
    expect(isDecimal(`${"0".repeat(64)}1`)).toBe(false);
    const started = performance.now();
    const huge = `${"0".repeat(5_000_000)}1`;
    expect(isDecimal(huge)).toBe(false);
    expect(() => add(huge, "1")).toThrow(DecimalError);
    expect(() => round(huge, 2)).toThrow(DecimalError);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("does not narrow a string to never when it is not a decimal", () => {
    expect(lengthOfNonDecimal("x")).toBe(1);
    expect(lengthOfNonDecimal("1")).toBe(0);
  });

  it("is false, not an error, for anything that is not text", () => {
    expect(isDecimal(5)).toBe(false);
    expect(isDecimal(null)).toBe(false);
    expect(isDecimal(undefined)).toBe(false);
  });

  it("is a RangeError", () => {
    expect(() => add("x", "0")).toThrow(RangeError);
  });
});
