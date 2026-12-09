import { DecimalError } from "@/platform/money";
import { describe, expect, it } from "vitest";

import { convert, rateOn } from "./conversion";

const rates = [
  { day: "2026-12-07", usdPerEur: "2" },
  { day: "2026-12-04", usdPerEur: "1.25" },
];

describe("rateOn", () => {
  it("takes the rate of the day, or the latest before it, whatever the order of the list", () => {
    expect(rateOn(rates, "2026-12-07")?.usdPerEur).toBe("2");
    expect(rateOn(rates, "2026-12-04")?.usdPerEur).toBe("1.25");
    expect(rateOn(rates, "2026-12-06")?.day).toBe("2026-12-04"); // a Sunday
    expect(rateOn(rates, "2027-03-01")?.day).toBe("2026-12-07");
    expect(rateOn(rates)?.day).toBe("2026-12-07");
  });

  it("never looks ahead: no rate on or before the day means no rate", () => {
    expect(rateOn(rates, "2026-12-03")).toBeNull();
    expect(rateOn([], "2026-12-03")).toBeNull();
  });

  it("refuses a rate that cannot be one", () => {
    for (const usdPerEur of ["0", "0.0000", "-1.1", "1.12345", "abc"]) {
      expect(() => rateOn([{ day: "2026-12-04", usdPerEur }])).toThrow(DecimalError);
    }
  });
});

describe("convert", () => {
  it("leaves an amount in its own currency as it is, without a rate", () => {
    expect(convert("12.3456789", "USD", "USD", [], "2026-12-07")).toEqual({ kind: "ok", amount: "12.3456789", rateDay: null });
    expect(convert("12.5", "EUR", "EUR", [], "2026-12-07")).toEqual({ kind: "ok", amount: "12.5", rateDay: null });
  });

  it("turns USD into EUR dividing by the rate in force, at 12 decimals", () => {
    expect(convert("10", "USD", "EUR", rates, "2026-12-04")).toEqual({ kind: "ok", amount: "8", rateDay: "2026-12-04" });
    expect(convert("10", "USD", "EUR", rates, "2026-12-05")).toEqual({ kind: "ok", amount: "8", rateDay: "2026-12-04" });
    // 1 / 3 would need infinite decimals: 2 / 3 rounds at the 12th, half away from zero.
    expect(convert("2", "USD", "EUR", [{ day: "2026-12-04", usdPerEur: "3" }], "2026-12-04")).toEqual({
      kind: "ok",
      amount: "0.666666666667",
      rateDay: "2026-12-04",
    });
  });

  it("turns EUR into USD multiplying by the rate in force", () => {
    expect(convert("2", "EUR", "USD", [{ day: "2026-12-08", usdPerEur: "1.0846" }], "2026-12-09")).toEqual({
      kind: "ok",
      amount: "2.1692",
      rateDay: "2026-12-08",
    });
  });

  it("answers no_rate instead of inventing one, but a zero amount needs none", () => {
    expect(convert("0.01", "USD", "EUR", rates, "2026-12-03")).toEqual({ kind: "no_rate" });
    expect(convert("5", "EUR", "USD", [], "2026-12-03")).toEqual({ kind: "no_rate" });
    expect(convert("0", "USD", "EUR", [], "2026-12-03")).toEqual({ kind: "ok", amount: "0", rateDay: null });
    expect(convert("0.000", "EUR", "USD", [], "2026-12-03")).toEqual({ kind: "ok", amount: "0.000", rateDay: null });
  });

  it("refuses text that is not an amount", () => {
    expect(() => convert("1e3", "USD", "EUR", rates, "2026-12-04")).toThrow(DecimalError);
  });
});
