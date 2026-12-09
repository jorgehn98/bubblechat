import { describe, expect, it } from "vitest";

import type { ClientMetrics } from "@/crosscut/metrics";
import { dictionary } from "@/platform/i18n";

import { homeKpis } from "./_home-kpis";

const metrics = (insights: { analyzed: number; resolvedPercent: number | null; withUnanswered: number }) =>
  ({ totals: { conversations: 16, contacts: 4 }, insights }) as unknown as ClientMetrics;
const values = (value: ClientMetrics) => homeKpis("es", dictionary("es"), "2026-12-09", value).items.map((item) => [item.value, item.unit]);

describe("the client home's figures", () => {
  it("are the month's conversations and contacts, and what its analyses say", () => {
    expect(values(metrics({ analyzed: 14, resolvedPercent: 66.7, withUnanswered: 5 }))).toEqual([
      ["16", undefined],
      ["4", undefined],
      ["66,7", "%"],
      ["5", undefined],
    ]);
  });

  it("show a dash, not a zero, for what no analysis says", () => {
    expect(values(metrics({ analyzed: 0, resolvedPercent: null, withUnanswered: 0 })).slice(2)).toEqual([["—", undefined], ["—", undefined]]);
    // All unclear: no share to give, but the unanswered questions are known.
    expect(values(metrics({ analyzed: 2, resolvedPercent: null, withUnanswered: 0 })).slice(2)).toEqual([["—", undefined], ["0", undefined]]);
  });
});
