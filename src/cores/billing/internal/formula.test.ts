import { DecimalError } from "@/platform/money";
import { describe, expect, it } from "vitest";

import { computeMonth, type DayCost, type FormulaInput } from "./formula";
import { daysOfMonth } from "./periods";

const day = (date: string, aiUsd: string, infraUsd = "0", aiReconciled = false): DayCost => ({ day: date, aiUsd, aiReconciled, infraUsd });

/** A USD instance with nothing on top, so each test names only what it checks. */
const base: FormulaInput = { currency: "USD", periodEnd: "2026-12-31", days: [], manual: null, fee: "0", marginPct: "0", feePct: "0", rates: [] };

describe("computeMonth", () => {
  it("computes a month in EUR: every component rounded, the total their sum", () => {
    // 2026-12-01 at 1.25 USD per EUR. ai = 10 / 1.25 = 8, infra = 5 / 1.25 = 4.
    // commission = 8 * 5.5 % = 0.44. margin = (4 + 8 + 0.44) * 10 % = 1.244 -> 1.24.
    // total = 20 + 4 + 8 + 0.44 + 1.24 = 33.68.
    const result = computeMonth({
      ...base,
      currency: "EUR",
      days: [day("2026-12-01", "10", "5")],
      fee: "20.00",
      marginPct: "10",
      feePct: "5.5",
      rates: [{ day: "2026-12-01", usdPerEur: "1.25" }],
    });
    expect(result).toEqual({
      kind: "ok",
      currency: "EUR",
      fee: "20.00",
      infra: "4.00",
      ai: "8.00",
      commission: "0.44",
      margin: "1.24",
      total: "33.68",
      reconciledDays: 0,
      fxLastDay: "2026-12-01",
    });
  });

  it("computes a month in USD without any rate, rounding half away from zero", () => {
    // ai 12.345 -> 12.35; infra 0.005 -> 0.01; commission = 12.345 * 5.5 % = 0.678975 -> 0.68.
    // total = 0 + 0.01 + 12.35 + 0.68 + 0 = 13.04.
    expect(computeMonth({ ...base, days: [day("2026-12-01", "12.345", "0.005")], feePct: "5.5" })).toEqual({
      kind: "ok",
      currency: "USD",
      fee: "0.00",
      infra: "0.01",
      ai: "12.35",
      commission: "0.68",
      margin: "0.00",
      total: "13.04",
      reconciledDays: 0,
      fxLastDay: null,
    });
  });

  it("makes the total the sum of the rounded components, not the rounded sum", () => {
    // ai 0.005 -> 0.01 and infra 0.005 -> 0.01: the components show 0.02. Rounding the exact sum
    // (0.010) would give 0.01, and the admin's breakdown would not add up to the client's total.
    const result = computeMonth({ ...base, days: [day("2026-12-01", "0.005", "0.005")] });
    expect(result).toMatchObject({ kind: "ok", ai: "0.01", infra: "0.01", total: "0.02" });
  });

  it("applies a negative margin as a discount on infrastructure, AI and commission, not on the fee", () => {
    // commission = 100 * 5.5 % = 5.5. margin = (50 + 100 + 5.5) * -10 % = -15.55.
    // total = 10 + 50 + 100 + 5.5 - 15.55 = 149.95.
    expect(computeMonth({ ...base, days: [day("2026-12-01", "100", "50")], fee: "10", marginPct: "-10", feePct: "5.5" })).toMatchObject({
      kind: "ok",
      commission: "5.50",
      margin: "-15.55",
      total: "149.95",
    });
    // A negative half cent rounds away from zero too: 0.05 * -10 % = -0.005 -> -0.01. total = 0.05 - 0.01.
    expect(computeMonth({ ...base, days: [day("2026-12-01", "0.05")], marginPct: "-10" })).toMatchObject({ margin: "-0.01", total: "0.04" });
  });

  it("converts each day with the rate in force that day: a weekend uses the Friday rate", () => {
    // 2026-12-04 is a Friday. Fri 10 / 1.25 = 8; Sat and Sun have no rate and use Friday's: 8 and 8;
    // Mon 10 / 2 = 5. ai = 29.
    const result = computeMonth({
      ...base,
      currency: "EUR",
      days: [day("2026-12-04", "10"), day("2026-12-05", "10"), day("2026-12-06", "10"), day("2026-12-07", "10")],
      rates: [
        { day: "2026-12-07", usdPerEur: "2" },
        { day: "2026-12-04", usdPerEur: "1.25" },
      ],
    });
    expect(result).toMatchObject({ kind: "ok", ai: "29.00", total: "29.00", fxLastDay: "2026-12-07" });
  });

  it("does not use a rate published after the day, and answers no_rate", () => {
    // Saturday 2026-12-05 only has Monday's rate ahead of it: none on or before it.
    const result = computeMonth({
      ...base,
      currency: "EUR",
      days: [day("2026-12-05", "10", "0", true)],
      fee: "20",
      rates: [{ day: "2026-12-07", usdPerEur: "2" }],
    });
    expect(result).toEqual({ kind: "no_rate", currency: "EUR", fee: "20.00", reconciledDays: 1 });
  });

  it("answers no_rate, with the fee, when no rate exists for an amount that needs one", () => {
    expect(computeMonth({ ...base, currency: "EUR", days: [day("2026-12-01", "0.01")], fee: "7.5" })).toEqual({
      kind: "no_rate",
      currency: "EUR",
      fee: "7.50",
      reconciledDays: 0,
    });
    // A manual amount in USD for a EUR instance needs one as well.
    expect(computeMonth({ ...base, currency: "EUR", manual: { amount: "10", currency: "USD" } })).toMatchObject({ kind: "no_rate" });
  });

  it("needs no rate for zero amounts or for amounts already in the instance currency", () => {
    // Zero cost in every day, a manual amount in EUR for a EUR instance: nothing to convert.
    const result = computeMonth({
      ...base,
      currency: "EUR",
      days: [day("2026-12-01", "0"), day("2026-12-02", "0.000", "0")],
      manual: { amount: "40", currency: "EUR" },
      fee: "10",
    });
    expect(result).toEqual({
      kind: "ok",
      currency: "EUR",
      fee: "10.00",
      infra: "40.00",
      ai: "0.00",
      commission: "0.00",
      margin: "0.00",
      total: "50.00",
      reconciledDays: 0,
      fxLastDay: null,
    });
  });

  it("counts the fee whole and nothing else when the month has no cost yet", () => {
    expect(computeMonth({ ...base, fee: "15", marginPct: "50", feePct: "5.5" })).toMatchObject({ kind: "ok", fee: "15.00", total: "15.00" });
  });

  it("converts a manual amount in the other currency with the rate of the last day of the period", () => {
    // Instance EUR, manual 100 USD. The period ends on 2026-12-31, rate 2: 100 / 2 = 50, although the last day with
    // cost is the 30th. infra = 1.25 / 1.25 (the 30th) + 50 = 51: the 30th's rate is not the one of the manual amount.
    const result = computeMonth({
      ...base,
      currency: "EUR",
      days: [day("2026-12-30", "0", "1.25")],
      manual: { amount: "100", currency: "USD" },
      rates: [
        { day: "2026-12-30", usdPerEur: "1.25" },
        { day: "2026-12-31", usdPerEur: "2" },
      ],
    });
    expect(result).toMatchObject({ kind: "ok", infra: "51.00", total: "51.00", fxLastDay: "2026-12-31" });
    // Instance USD, manual 100 EUR at 1.25: 125.
    expect(
      computeMonth({ ...base, days: [day("2026-12-30", "0")], manual: { amount: "100", currency: "EUR" }, rates: [{ day: "2026-12-30", usdPerEur: "1.25" }] }),
    ).toMatchObject({ kind: "ok", infra: "125.00", fxLastDay: "2026-12-30" });
    // A period without days takes the rate in force on its last day: here the 4th's.
    expect(computeMonth({ ...base, manual: { amount: "100", currency: "EUR" }, rates: [{ day: "2026-12-04", usdPerEur: "1.5" }] })).toMatchObject({
      infra: "150.00",
    });
  });

  it("converts the manual amount with the rate of periodEnd, not a later one: the open month so far ends today", () => {
    // Open month on the 15th: 100 USD / 1.25 = 80. The rate of the 31st (2) does not exist yet for that period.
    const result = computeMonth({
      ...base,
      currency: "EUR",
      periodEnd: "2026-12-15",
      manual: { amount: "100", currency: "USD" },
      rates: [
        { day: "2026-12-15", usdPerEur: "1.25" },
        { day: "2026-12-31", usdPerEur: "2" },
      ],
    });
    expect(result).toMatchObject({ kind: "ok", infra: "80.00", fxLastDay: "2026-12-15" });
  });

  it("refuses days outside the period: another month, or after periodEnd", () => {
    expect(() => computeMonth({ ...base, days: [day("2026-11-30", "1")] })).toThrow(DecimalError);
    expect(() => computeMonth({ ...base, periodEnd: "2026-12-15", days: [day("2026-12-16", "1")] })).toThrow(DecimalError);
    expect(() => computeMonth({ ...base, periodEnd: "2026-02-30" })).toThrow(DecimalError);
    expect(computeMonth({ ...base, periodEnd: "2026-12-15", days: [day("2026-12-15", "1")] })).toMatchObject({ kind: "ok", ai: "1.00" });
  });

  it("never lets a margin of -100 % take the total under the fee, whatever the rounding", () => {
    // 0.004 of AI and 0.004 of infrastructure round to 0.00 each, but the margin -(0.008) rounds to -0.01: unclamped,
    // the total would be fee - 0.01. Clamped, the rounded margin cancels exactly what is rounded above it: 0.00.
    expect(computeMonth({ ...base, days: [day("2026-12-01", "0.004", "0.004")], fee: "10", marginPct: "-100" })).toMatchObject({
      kind: "ok",
      ai: "0.00",
      infra: "0.00",
      margin: "0.00",
      total: "10.00",
    });
    // 0.005 and 0.005 round to 0.01 each; the exact margin -(0.010) would round to -0.01 and leave 0.01 over the
    // fee. At -100 % the margin cancels the rounded parts, 0.02: the total is the fee.
    expect(computeMonth({ ...base, days: [day("2026-12-01", "0.005", "0.005")], marginPct: "-100" })).toMatchObject({
      ai: "0.01",
      infra: "0.01",
      margin: "-0.02",
      total: "0.00",
    });
    // Not exactly -100 %: only the clamp applies. 0.0049 + 0.0049 round to 0.00 each, margin -(0.009799) -> -0.01 is cut to 0.00.
    expect(computeMonth({ ...base, days: [day("2026-12-01", "0.0049", "0.0049")], fee: "2", marginPct: "-99.99" })).toMatchObject({ margin: "0.00", total: "2.00" });
    // And a margin that does not go beyond its parts is left as it is: 12.345 + 0.005 + commission 0.678975 = 13.028975 * -99 %.
    // = -12.89868525 -> -12.90; the parts are 13.04, the total 3 + 13.04 - 12.90 = 3.14.
    expect(computeMonth({ ...base, days: [day("2026-12-01", "12.345", "0.005")], fee: "3", feePct: "5.5", marginPct: "-99" })).toMatchObject({ margin: "-12.90", total: "3.14" });
    // With a commission: ai 0.004 -> 0.00, commission 0.004 * 100 % = 0.004 -> 0.00, infra 0.004 -> 0.00.
    expect(computeMonth({ ...base, days: [day("2026-12-01", "0.004", "0.004")], feePct: "100", marginPct: "-100", fee: "1" })).toMatchObject({
      commission: "0.00",
      margin: "0.00",
      total: "1.00",
    });
    // At -100 % the parts above the fee cancel exactly: 12.345 -> 12.35 AI, commission 0.678975 -> 0.68, infra 0.005 -> 0.01,
    // so the margin is -13.04 (the exact one, -13.028975, would round to -13.03 and leave 0.01 over).
    expect(computeMonth({ ...base, days: [day("2026-12-01", "12.345", "0.005")], fee: "3", feePct: "5.5", marginPct: "-100" })).toMatchObject({
      ai: "12.35",
      infra: "0.01",
      commission: "0.68",
      margin: "-13.04",
      total: "3.00",
    });
  });

  it("accepts the same ranges as the settings commands, and nothing else", () => {
    const ok = { ...base, fee: "1000000", feePct: "100", marginPct: "1000" };
    expect(computeMonth(ok)).toMatchObject({ kind: "ok" });
    expect(computeMonth({ ...ok, fee: "0", feePct: "0", marginPct: "-100" })).toMatchObject({ kind: "ok" });
    for (const bad of [
      { fee: "1000000.01" },
      { fee: "-0.01" },
      { fee: "1.234" },
      { fee: "1.230" },
      { feePct: "100.01" },
      { feePct: "-1" },
      { feePct: "5.555" },
      { marginPct: "1000.01" },
      { marginPct: "-100.01" },
      { marginPct: "10.123" },
    ]) {
      expect(() => computeMonth({ ...base, ...bad })).toThrow(DecimalError);
    }
  });

  it("adds up whole months of 28, 29, 30 and 31 days", () => {
    // 1 USD of AI and 0.5 USD of infrastructure every day: ai = N, infra = N / 2, total = 1.5 N.
    for (const [first, days, ai, infra, total] of [
      ["2026-02-01", 28, "28.00", "14.00", "42.00"],
      ["2028-02-01", 29, "29.00", "14.50", "43.50"],
      ["2026-04-01", 30, "30.00", "15.00", "45.00"],
      ["2026-01-01", 31, "31.00", "15.50", "46.50"],
    ] as const) {
      const month = daysOfMonth(first);
      expect(month).toHaveLength(days);
      expect(computeMonth({ ...base, periodEnd: month.at(-1) as string, days: month.map((d) => day(d, "1", "0.5")) })).toMatchObject({ kind: "ok", ai, infra, total });
    }
  });

  it("counts the reconciled days", () => {
    const days = [day("2026-12-01", "1", "0", true), day("2026-12-02", "1", "0", false), day("2026-12-03", "1", "0", true)];
    expect(computeMonth({ ...base, days })).toMatchObject({ reconciledDays: 2 });
  });

  it("does not let the order of the days change the amounts", () => {
    const days = [day("2026-12-04", "3.333", "1.111"), day("2026-12-05", "7.777", "2.222"), day("2026-12-06", "0.001", "9.999")];
    const rates = [{ day: "2026-12-04", usdPerEur: "1.0846" }];
    const input = { ...base, currency: "EUR" as const, rates, feePct: "5.5", marginPct: "12.5", fee: "9.99" };
    expect(computeMonth({ ...input, days })).toEqual(computeMonth({ ...input, days: days.toReversed() }));
  });

  it("refuses inputs that are not amounts, duplicated days and negative costs", () => {
    expect(() => computeMonth({ ...base, days: [day("2026-12-01", "1e3")] })).toThrow(DecimalError);
    expect(() => computeMonth({ ...base, days: [day("2026-12-01", "-1")] })).toThrow(DecimalError);
    expect(() => computeMonth({ ...base, days: [day("2026-12-01", "1"), day("2026-12-01", "2")] })).toThrow(DecimalError);
    expect(() => computeMonth({ ...base, days: [day("2026-02-30", "1")] })).toThrow(DecimalError);
    expect(() => computeMonth({ ...base, fee: "ten" })).toThrow(DecimalError);
  });
});
