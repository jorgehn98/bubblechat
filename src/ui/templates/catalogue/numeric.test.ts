import { describe, expect, it } from "vitest";

import { isNumericColumn } from "./numeric";

describe("isNumericColumn", () => {
  it.each([
    ["integers", ["12", "7", "1500"]],
    ["a decimal comma and a decimal point", ["12,50", "3.99", "0,5"]],
    ["thousands separators in both conventions", ["1.234,56", "1,234.56", "12 345", "12 345,00"]],
    ["a leading minus", ["-4", "−2,5", "10"]],
    ["currency symbols before or after", ["12,50 €", "€ 3", "$4.99", "£1,200"]],
    ["percent", ["21 %", "7,5%", "0%"]],
    ["empty cells next to figures", ["15", undefined, "", "  ", "20"]],
  ])("accepts %s", (_, values) => {
    expect(isNumericColumn(values)).toBe(true);
  });

  it.each([
    ["no values at all", []],
    ["only empty cells", [undefined, "", " "]],
    ["a single word among the figures", ["12", "agotado", "7"]],
    ["a unit that is not a currency or percent", ["12 kg", "3 kg"]],
    ["codes with a leading zero", ["08001", "28004"]],
    ["dates", ["2026-12-08", "2026-12-09"]],
    ["a range", ["10-20", "30"]],
    ["two numbers in a cell", ["1 2", "3"]],
    ["a misplaced thousands group", ["1.23.456", "7"]],
  ])("rejects %s", (_, values) => {
    expect(isNumericColumn(values)).toBe(false);
  });
});
