import { describe, expect, it } from "vitest";

import type { BotSpendCap } from "@/cores/models";
import { dictionary } from "@/platform/i18n";

import { spendView } from "./_spend";

const cap: BotSpendCap = {
  monthlyUsd: "25.0000",
  hourlyUsd: "2.5000",
  spentMonthUsd: "21.300000000000",
  spentHourUsd: "0.450000000000",
  pendingCalls: 2,
  state: "near",
};

const valueOf = (monthlyUsd: string) => spendView("en", dictionary("en"), { ...cap, monthlyUsd }).value;

describe("spendView", () => {
  it("formats the exact decimal text for the locale, with two to four decimals", () => {
    expect(spendView("en", dictionary("en"), cap).figures).toEqual({ month: "21.30 USD", hour: "0.45 USD", cap: "25.00 USD", ceiling: "2.50 USD" });
    expect(spendView("es", dictionary("es"), { ...cap, spentMonthUsd: "1234.56785" }).figures.month).toBe("1234,5679 USD");
  });

  it("gives the field the stored cap without its trailing zeros", () => {
    expect([valueOf("25.0000"), valueOf("12.5000"), valueOf("0.0500"), valueOf("100")]).toEqual(["25", "12.5", "0.05", "100"]);
  });

  it("shows the fourth decimal of a cap with three, so the field does not read as a thousands separator", () => {
    expect([valueOf("12.3450"), valueOf("12.3456"), valueOf("1000.0000")]).toEqual(["12.3450", "12.3456", "1000"]);
  });

  it("fills the bar with the month's spend over the cap and keeps the real percentage in words", () => {
    expect(spendView("en", dictionary("en"), cap).percent).toEqual({ value: 85, text: "85%" });
    // Over the cap (a turn in flight can overshoot): the bar stops at full, the text does not hide it.
    expect(spendView("en", dictionary("en"), { ...cap, spentMonthUsd: "28.000000000000", state: "reached" }).percent).toEqual({ value: 100, text: "112%" });
  });

  it("has no cap, ceiling, bar or field value without a cap", () => {
    const view = spendView("en", dictionary("en"), { ...cap, monthlyUsd: null, hourlyUsd: null, pendingCalls: 0, state: "none" });
    expect(view).toMatchObject({ state: "none", value: "", percent: null, pendingNote: undefined, figures: { cap: null, ceiling: null } });
  });

  it("says how many calls have no cost yet, only when there are some", () => {
    expect(spendView("en", dictionary("en"), cap).pendingNote).toBe("2 calls have no cost yet, so the spend may be a little higher.");
    expect(spendView("en", dictionary("en"), { ...cap, pendingCalls: 1 }).pendingNote).toBe("1 call has no cost yet, so the spend may be a little higher.");
    expect(spendView("en", dictionary("en"), { ...cap, pendingCalls: 0 }).pendingNote).toBeUndefined();
  });
});
