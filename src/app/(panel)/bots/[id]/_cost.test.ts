import { describe, expect, it } from "vitest";

import type { ClientBreakdown } from "@/cores/billing";
import { dictionary } from "@/platform/i18n";

import { botMonthCost } from "./_cost";

const data = (ai: string | null) =>
  ({ currency: "EUR", missing: ai === null ? "no_rate" : null, amounts: { ai }, splits: { byBot: [{ key: "faro", amount: ai }] } }) as unknown as ClientBreakdown;
const cost = (botId: string, value: ClientBreakdown | null) => botMonthCost("es", dictionary("es"), { botId, data: value });

describe("botMonthCost", () => {
  it("is the bot's part of the client's AI at cost", () => {
    expect(cost("faro", data("2.11"))).toEqual({ value: "2,11 €", note: "Coste de OpenRouter, sin su comisión." });
  });

  it("is a real 0 for a bot that spent nothing, and a dash when it cannot be known", () => {
    expect(cost("quiet", data("2.11")).value).toBe("0,00 €");
    expect(cost("faro", data(null))).toEqual({ value: "—", note: "Sin tipo de cambio" });
    expect(cost("faro", null)).toEqual({ value: "—", note: "No se ha podido leer." });
  });
});
