import { describe, expect, it } from "vitest";

import type { ClientBreakdown } from "@/cores/billing";

import { projectClientBreakdown } from "./_projection";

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
