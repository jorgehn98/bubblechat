import { describe, expect, it } from "vitest";

import type { ClientTotal } from "@/cores/billing";
import { dictionary } from "@/platform/i18n";

import { clientHomeView } from "./home";

const m = dictionary("es");
const total = (missing: ClientTotal["missing"]): ClientTotal => ({
  currency: "EUR",
  taxes: "excluded",
  month: "2026-12-01",
  today: "2026-12-08",
  daysElapsed: 8,
  daysInMonth: 31,
  toDate: null,
  forecast: null,
  missing,
  previous: [],
  freshness: { reconciledThrough: null },
});
const reason = (missing: ClientTotal["missing"]) =>
  clientHomeView({ locale: "es", m, name: "Lumbre", bots: [], total: total(missing), today: "2026-12-08" }).usage.texts.noRate;

describe("the client's home", () => {
  it("words why there is no total without saying which part of the cost is missing", () => {
    expect(reason("no_rate")).toBe(m.home.usage.noRate);
    expect(reason("unavailable")).toBe(m.home.usage.incomplete);
  });
});