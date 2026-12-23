import { describe, expect, it } from "vitest";

import type { ClientInfraCost } from "@/cores/infra";
import type { DailyCost } from "@/cores/models";

import { forecastOf, periodCosts, type ClientCosts, type Terms } from "./month";

// The windows of the forecast (BIL-D15) on made-up costs: today is 2026-12-09, so the window is 25 November to 8 December
// and 22 days remain. A USD instance with no fee, commission or margin: the forecast is the cost itself.

const TODAY = "2026-12-09";
const terms: Terms = { currency: "USD", fee: "0", marginPct: "0", feePct: "0", rates: [], defaultFee: false, defaultMargin: false };

const aiDay = (day: string, costUsd: string): DailyCost => ({
  clientId: "c",
  day,
  costUsd,
  reconciled: true,
  estimateUsd: costUsd,
  actualUsd: costUsd,
  pendingCalls: 0,
  keyMode: "client",
});
const railway = (coveredFrom: string | null, days: Array<{ day: string; usd: string }> = []): ClientInfraCost => ({ clientId: "c", source: "railway", coveredFrom, days });

const forecast = (costs: ClientCosts, createdDay: string) => forecastOf(terms, costs, periodCosts(costs, "2026-12-01", TODAY), TODAY, { createdDay, archived: false });

describe("forecastOf", () => {
  it("calls a day after the client was created and before Railway read it uncovered, though the month so far is covered", () => {
    expect(forecast({ ai: [], infra: railway("2026-12-01") }, "2026-11-28")).toEqual({ forecast: null, missing: "infra_uncovered" });
  });

  it("averages the AI only over the days since the client was created, while Railway's reach further back", () => {
    // AI: 4 on the 5th, over the 4 days since (5th to 8th): 1 a day, 22 more: 26. Over Railway's 14 days it would be
    // 4 + 22 * 4 / 14 = 10.29. Infra: 14 over 14 days, 1 a day for 22 days: 22.
    const costs = { ai: [aiDay("2026-12-05", "4")], infra: railway("2026-11-01", [{ day: "2026-11-25", usd: "14" }]) };
    expect(forecast(costs, "2026-12-05")).toEqual({ forecast: "48.00", missing: null });
  });

  it("says a client created today on Railway without coverage is uncovered, not without history", () => {
    expect(forecast({ ai: [], infra: railway(null) }, TODAY)).toEqual({ forecast: null, missing: "infra_uncovered" });
  });
});
