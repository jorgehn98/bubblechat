// The month block of a bot's summary: its states, the table that adds up to the total and where the queues lead.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { BotMetrics, Figures } from "@/crosscut/metrics";
import { dictionary } from "@/platform/i18n";
import { BotInsights } from "@/ui/templates/bot/BotInsights";

import { botInsightsBlock } from "./_insights";

const figures = (over: Partial<Figures> = {}): Figures => ({ conversations: 0, messages: 0, contacts: 0, inputTokens: 0, outputTokens: 0, ...over });
const insights = {
  analyzed: 4,
  resolved: 2,
  unresolved: 1,
  unclear: 1,
  resolvedPercent: 66.7,
  sentiment: { negative: 1, neutral: 1, positive: 2 },
  sentimentMean: 0.25,
  topIntents: [{ intent: "price" as const, count: 3 }],
  flagged: 1,
  withUnanswered: 2,
};
const none = { ...insights, analyzed: 0, resolved: 0, unresolved: 0, unclear: 0, resolvedPercent: null, sentimentMean: null, topIntents: [], flagged: 0, withUnanswered: 0 };
const metrics: BotMetrics = {
  month: "2026-11-01",
  totals: figures({ conversations: 3, messages: 9, contacts: 1, inputTokens: 1500, outputTokens: 500 }),
  byAppearance: {
    a1: figures({ conversations: 2, messages: 7, contacts: 1, inputTokens: 1000, outputTokens: 200 }),
    gone: figures({ conversations: 1, messages: 2, inputTokens: 400, outputTokens: 300 }),
    "": figures({ inputTokens: 100 }),
  },
  insights,
};

const block = (over: Partial<Parameters<typeof botInsightsBlock>[0]> = {}) =>
  botInsightsBlock({
    locale: "es",
    m: dictionary("es"),
    admin: false,
    botId: "b1",
    requestedMonth: "2026-11",
    today: "2026-12-09",
    appearances: [
      { id: "a1", name: "Alameda", accent: "#000000" },
      { id: "a2", name: "Quieta", accent: "#ffffff" },
    ],
    metrics,
    status: { enabled: true, idleMinutes: 30 },
    cost: { value: "2,11 €", note: "Coste de OpenRouter, sin su comisión." },
    ...over,
  });
const ready = (over?: Parameters<typeof block>[0]) => {
  const { view } = block(over);
  if (view.state !== "ready") throw new Error(view.state);
  return view;
};

/** The block of a month whose figures could not be read. */
const painted = (admin: boolean) => renderToStaticMarkup(createElement(BotInsights, block({ admin, metrics: null })));

describe("a bot's month", () => {
  it("shows every appearance, with what has no listed one, so the rows add up to the total", () => {
    const { metrics: shown } = ready();
    expect(shown.appearances.map((row) => [row.name, row.conversations, row.tokens])).toEqual([
      ["Alameda", "2", "1200"],
      ["Quieta", "0", "0"],
      ["Apariencia desconocida", "1", "700"],
      ["Sin apariencia", null, "100"],
    ]);
    expect(shown.total).toEqual({ conversations: "3", messages: "9", contacts: "1", tokens: "2000" });
  });

  it("opens the flagged and unresolved queues on their tab, and the unanswered questions on their page, of that bot and month", () => {
    const { analysis } = ready();
    if (analysis.state !== "ready") throw new Error(analysis.state);
    expect(analysis.attention).toEqual({
      flagged: { count: "1", href: "/conversations?tab=flagged&bot=b1&from=2026-11-01&to=2026-11-30" },
      unresolved: { count: "1", href: "/conversations?tab=unresolved&bot=b1&from=2026-11-01&to=2026-11-30" },
      unanswered: { count: "2", href: "/unanswered?bot=b1&month=2026-11" },
    });
    const html = renderToStaticMarkup(createElement(BotInsights, block()));
    expect(html).toContain("Con preguntas sin respuesta");
    expect(html.match(/href="\/conversations\?/g)).toHaveLength(2);
    expect(analysis.resolvedPct).toBe("66,7");
    expect(analysis.sentiment.words).toBe("Algo positivo");
    expect(analysis.intents).toEqual([{ key: "price", label: "Precio", count: "3", share: expect.stringContaining("75") }]);
  });

  it("gives the cost to the admin only", () => {
    expect(ready({ admin: true }).cost).toBe("2,11 €");
    const client = block();
    expect(JSON.stringify(client)).not.toMatch(/2,11|OpenRouter|IA a coste|Ajustes · Analítica/);
    expect(block({ admin: true }).texts.offSettings).toBe("Encenderlo en Ajustes · Analítica");
  });

  it("keeps the admin's cost when the month's figures cannot be read", () => {
    expect(painted(true)).toContain("2,11 €");
    expect(painted(true)).toContain("No se ha podido leer el resumen del mes.");
    expect(painted(false)).not.toMatch(/2,11|Coste del mes/);
  });

  it("says off, or that nothing is analysed yet only while the month is running", () => {
    const quiet = { ...metrics, insights: none };
    expect(ready({ metrics: quiet, status: { enabled: false, idleMinutes: 30 } }).analysis).toEqual({ state: "off" });
    expect(ready({ metrics: quiet, admin: true, status: { enabled: false, idleMinutes: 30 } }).analysis).toEqual({
      state: "off",
      settingsHref: "/settings/analytics",
    });
    expect(block({ metrics: quiet, requestedMonth: undefined }).texts.waiting).toContain("{minutes}");
    expect(block({ metrics: quiet }).texts.waiting).toBe("No se analizó ninguna conversación en este mes.");
  });

  it("is empty without activity, and an error with a retry of the same month when it could not be read", () => {
    expect(block({ metrics: { ...metrics, totals: figures(), byAppearance: {}, insights: none } }).view.state).toBe("empty");
    expect(block({ metrics: null, cost: undefined }).view).toEqual({ state: "error", retryHref: "/bots/b1?month=2026-11" });
  });

  it("takes only a month of the picker", () => {
    expect(block({ requestedMonth: "2019-01" }).month.value).toBe("2026-12");
    expect(block({ requestedMonth: "2026-11-01" }).month.value).toBe("2026-12");
    expect(block().month.options).toHaveLength(13);
  });
});
