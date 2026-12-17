import { describe, expect, it } from "vitest";

import type { ClientBreakdown } from "@/cores/billing";
import type { BotMetrics } from "@/crosscut/metrics";

import { projectClientBreakdown, projectFeedback } from "./_projection";

describe("projectFeedback", () => {
  it("projects only the two counts", () => {
    const metrics = { feedback: { positive: 3, negative: 1 }, timeSavedMinutes: 0 } as unknown as BotMetrics;
    expect(projectFeedback(metrics)).toEqual({ positive: 3, negative: 1 });
  });
});

describe("projectClientBreakdown", () => {
  it("names the month and the earlier ones as YYYY-MM, which the tools take back", () => {
    const breakdown = {
      month: "2026-12-01",
      currency: "EUR",
      amounts: {},
      flags: {},
      close: null,
      splits: { byBot: [], byModel: [], byPurpose: [] },
      months: [{ month: "2026-11-01", currency: "EUR", total: "42.97", status: "closed" }],
      freshness: { reconciledThrough: null, railway: null, fx: null },
    } as unknown as ClientBreakdown;
    expect(projectClientBreakdown(breakdown)).toMatchObject({
      month: "2026-12",
      months: [{ month: "2026-11", currency: "EUR", total: "42.97", status: "closed" }],
    });
  });
});
