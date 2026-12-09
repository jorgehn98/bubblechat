import { describe, expect, it } from "vitest";

import type { ClientBreakdown } from "@/cores/billing";
import { dictionary } from "@/platform/i18n";

import { botMonthCost } from "./_cost";

const data = (ai: string | null) =>
  ({ currency: "EUR", missing: ai === null ? "no_rate" : null, amounts: { ai }, splits: { byBot: [{ key: "faro", amount: ai }] } }) as unknown as ClientBreakdown;
const cost = (botId: string, value: ClientBreakdown | null) => botMonthCost("es", dictionary("es"), { botId, month: "2026-12-01", data: value }).kpis[0];

describe("botMonthCost", () => {
  it("is the bot's part of the client's AI at cost", () => {
    expect(cost("faro", data("2.11"))).toMatchObject({ label: "IA a coste", value: "2,11 €" });
  });

  it("is a real 0 for a bot that spent nothing, and a dash when it cannot be known", () => {
    expect(cost("quiet", data("2.11"))?.value).toBe("0,00 €");
    expect(cost("faro", data(null))).toMatchObject({ value: "—", delta: "Sin tipo de cambio" });
    expect(cost("faro", null)?.value).toBe("—");
  });
});
