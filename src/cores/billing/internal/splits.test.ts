import { describe, expect, it } from "vitest";

import { proportionalParts } from "./splits";

const parts = (...usd: string[]) => usd.map((value, index) => ({ key: `k${index}`, usd: value }));
const amounts = (total: string, ...usd: string[]) => proportionalParts(total, parts(...usd)).map((part) => part.amount);

describe("proportionalParts", () => {
  it("gives the cents lost by rounding to the largest part, wherever it is", () => {
    expect(amounts("10.00", "1", "1", "1")).toEqual(["3.34", "3.33", "3.33"]);
    expect(amounts("10.00", "1", "1.0001", "1")).toEqual(["3.33", "3.34", "3.33"]);
  });

  it("never leaves a part below zero when many are rounded up", () => {
    expect(amounts("0.02", "1", "1", "1", "1")).toEqual(["0.00", "0.00", "0.01", "0.01"]);
  });

  it("keeps a total with nothing to split it by, and splits nothing of zero", () => {
    expect(proportionalParts("1.50", [])).toEqual([{ key: null, amount: "1.50" }]);
    expect(proportionalParts("0.00", [])).toEqual([]);
    expect(amounts("0.00", "0", "0")).toEqual(["0.00", "0.00"]);
    expect(amounts("0.00", "3")).toEqual(["0.00"]);
  });
});