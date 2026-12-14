import { describe, expect, it } from "vitest";

import type { ClientMetrics } from "@/crosscut/metrics";
import { dictionary } from "@/platform/i18n";

import { homeKpis } from "./_home-kpis";

const metrics = (insights: { analyzed: number; resolvedPercent: number | null; withUnanswered: number }, timeSavedMinutes = 0) =>
  ({ totals: { conversations: 16, contacts: 4 }, timeSavedMinutes, insights }) as unknown as ClientMetrics;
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

  it.each([
    ["es", [["45 min", "Estimación del trabajo que evita el asistente"], ["1 h", expect.anything()], ["12 h 35 min", expect.anything()]]],
    ["en", [["45 min", "Estimate of the work the assistant avoids"], ["1 hr", expect.anything()], ["12 hr 35 min", expect.anything()]]],
  ] as const)("give in %s the time saved, marked as an estimate, and not at all when it is zero", (locale, expected) => {
    const items = (minutes: number) => homeKpis(locale, dictionary(locale), "2026-12-09", metrics({ analyzed: 0, resolvedPercent: null, withUnanswered: 0 }, minutes)).items;
    expect([45, 60, 755].map((minutes) => items(minutes).at(-1)).map((item) => [item?.value.replaceAll("\u00a0", " "), item?.delta])).toEqual(expected);
    expect(items(0)).toHaveLength(4);
    expect(JSON.stringify(items(0))).not.toContain(dictionary(locale).metrics.timeSaved.label);
  });

  it("show a dash, not a zero, for what no analysis says", () => {
    expect(values(metrics({ analyzed: 0, resolvedPercent: null, withUnanswered: 0 })).slice(2)).toEqual([["—", undefined], ["—", undefined]]);
    // All unclear: no share to give, but the unanswered questions are known.
    expect(values(metrics({ analyzed: 2, resolvedPercent: null, withUnanswered: 0 })).slice(2)).toEqual([["—", undefined], ["0", undefined]]);
  });
});
