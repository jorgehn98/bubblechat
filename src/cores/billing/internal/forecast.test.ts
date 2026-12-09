import { describe, expect, it } from "vitest";

import { forecastMonth } from "./forecast";
import type { DayCost, FormulaInput } from "./formula";
import { daysBefore, forecastWindow } from "./periods";

const day = (date: string, aiUsd: string, infraUsd = "0"): DayCost => ({ day: date, aiUsd, aiReconciled: false, infraUsd });
const past = (date: string, aiUsd: string, infraUsd = "0") => ({ day: date, aiUsd, infraUsd });

const base: Omit<FormulaInput, "days" | "periodEnd"> = { currency: "USD", manual: null, fee: "0", marginPct: "0", feePct: "0", rates: [] };

describe("forecastMonth", () => {
  it("adds the average daily cost of the history for each remaining day", () => {
    // 2026-12-09, a 31-day month: 22 days remain (10th to 31st). History: 14 days at 1 USD of AI and 0.5 of infra.
    // ai = 3 days * 2 + 22 * 1 = 28; infra = 22 * 0.5 = 11; total = fee 10 + 11 + 28 = 49.
    const result = forecastMonth({
      ...base,
      fee: "10",
      today: "2026-12-09",
      toDate: [day("2026-12-01", "2"), day("2026-12-02", "2"), day("2026-12-03", "2")],
      history: forecastWindow("2026-12-09").map((d) => past(d, "1", "0.5")),
    });
    expect(result).toMatchObject({ kind: "ok", ai: "28.00", infra: "11.00", total: "49.00" });
  });

  it("counts the history of day 1 from the previous month, and nothing of today's month yet", () => {
    // On 2026-12-01 the window is 17 to 30 November. 30 days remain: 30 * 2 = 60, plus today's 3.
    const history = forecastWindow("2026-12-01");
    expect(history[0]).toBe("2026-11-17");
    expect(history.at(-1)).toBe("2026-11-30");
    const result = forecastMonth({ ...base, today: "2026-12-01", toDate: [day("2026-12-01", "3")], history: history.map((d) => past(d, "2")) });
    expect(result).toMatchObject({ kind: "ok", ai: "63.00", total: "63.00" });
  });

  it("averages over the days given when the history is short", () => {
    // 3 history days: 1, 0 and 0 -> average 1/3 = 0.333333333333. Two days remain (30th and 31st):
    // 2 * 0.333333333333 = 0.666666666666. ai = 4 + 0.666666666666 = 4.666666666666 -> 4.67.
    const result = forecastMonth({
      ...base,
      today: "2026-12-29",
      toDate: [day("2026-12-29", "4")],
      history: daysBefore("2026-12-29", 3).map((d, index) => past(d, index === 0 ? "1" : "0")),
    });
    expect(result).toMatchObject({ kind: "ok", ai: "4.67", total: "4.67" });
  });

  it("with no history keeps only what the month has so far, and the fee", () => {
    const result = forecastMonth({ ...base, fee: "12.50", today: "2026-12-09", toDate: [day("2026-12-09", "5")], history: [] });
    expect(result).toMatchObject({ kind: "ok", fee: "12.50", ai: "5.00", infra: "0.00", total: "17.50" });
  });

  it("converts the future days with the latest known rate and keeps fee and manual amount whole", () => {
    // EUR instance, only the 8th has a rate (2). Today the 9th: 4 USD -> 2 EUR with the 8th's rate.
    // History average 2 USD -> 1 EUR a day for 22 days. ai = 2 + 22 = 24. The manual 30 EUR is added once.
    const result = forecastMonth({
      ...base,
      currency: "EUR",
      fee: "5",
      manual: { amount: "30", currency: "EUR" },
      rates: [{ day: "2026-12-08", usdPerEur: "2" }],
      today: "2026-12-09",
      toDate: [day("2026-12-09", "4")],
      history: forecastWindow("2026-12-09").map((d) => past(d, "2")),
    });
    expect(result).toMatchObject({ kind: "ok", ai: "24.00", infra: "30.00", total: "59.00", fxLastDay: "2026-12-08" });
  });

  it("answers no_rate when future days need a rate that does not exist", () => {
    const result = forecastMonth({ ...base, currency: "EUR", fee: "5", today: "2026-12-09", toDate: [], history: [past("2026-12-08", "1")] });
    expect(result).toEqual({ kind: "no_rate", currency: "EUR", fee: "5.00", reconciledDays: 0 });
  });

  it("converts a manual amount with the rate in force on the last day of the month", () => {
    // Instance EUR, manual 100 USD. The month ends on the 31st: the latest rate known by then is the 9th's (4): 25.
    const result = forecastMonth({
      ...base,
      currency: "EUR",
      manual: { amount: "100", currency: "USD" },
      rates: [
        { day: "2026-12-08", usdPerEur: "2" },
        { day: "2026-12-09", usdPerEur: "4" },
      ],
      today: "2026-12-09",
      toDate: [],
      history: [],
    });
    expect(result).toMatchObject({ kind: "ok", infra: "25.00", fxLastDay: "2026-12-09" });
  });

  it("refuses a history with more than 14 days, a repeated day, a day not before today or an invalid one", () => {
    const input = { ...base, today: "2026-12-09", toDate: [] };
    const window = forecastWindow("2026-12-09").map((d) => past(d, "1"));
    expect(forecastMonth({ ...input, history: window })).toMatchObject({ kind: "ok" });
    expect(() => forecastMonth({ ...input, history: [past("2026-11-24", "1"), ...window] })).toThrow(RangeError);
    expect(() => forecastMonth({ ...input, history: [past("2026-12-08", "1"), past("2026-12-08", "2")] })).toThrow(RangeError);
    expect(() => forecastMonth({ ...input, history: [past("2026-12-09", "1")] })).toThrow(RangeError);
    expect(() => forecastMonth({ ...input, history: [past("2026-12-10", "1")] })).toThrow(RangeError);
    expect(() => forecastMonth({ ...input, history: [past("2026-02-30", "1")] })).toThrow(RangeError);
  });

  it("refuses days so far that are not in today's month or are after today", () => {
    const input = { ...base, today: "2026-12-09", history: [] };
    expect(() => forecastMonth({ ...input, toDate: [day("2026-11-30", "1")] })).toThrow(RangeError);
    expect(() => forecastMonth({ ...input, toDate: [day("2026-12-10", "1")] })).toThrow(RangeError);
  });
});
