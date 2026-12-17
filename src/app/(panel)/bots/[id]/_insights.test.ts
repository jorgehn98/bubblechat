// The month block of a bot's summary: its states, the table that adds up to the total and where the queues lead.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { BotModelMetrics } from "@/cores/models";
import type { ToolSummary } from "@/cores/tools";
import type { BotMetrics, BotTimeSaved, Figures } from "@/crosscut/metrics";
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
  timeSavedMinutes: 0,
  feedback: { positive: 0, negative: 0 },
  totals: figures({ conversations: 3, messages: 9, contacts: 1, inputTokens: 1500, outputTokens: 500 }),
  byAppearance: {
    a1: figures({ conversations: 2, messages: 7, contacts: 1, inputTokens: 1000, outputTokens: 200 }),
    gone: figures({ conversations: 1, messages: 2, inputTokens: 400, outputTokens: 300 }),
    "": figures({ inputTokens: 100 }),
  },
  insights,
};

const modelMetrics: BotModelMetrics = {
  month: "2026-11-01",
  totals: {
    calls: 3,
    failed: 1,
    durationSamples: 2,
    firstTokenSamples: 1,
    meanDurationMs: 850,
    maxDurationMs: 1200,
    meanFirstTokenMs: 200,
    tokensPerSecond: 25.5,
    costUsd: "0.003",
    costPerCallUsd: "0.001",
    costComplete: false,
  },
  byModel: [
    {
      model: "openai/gpt-x",
      calls: 2,
      failed: 1,
      durationSamples: 2,
      firstTokenSamples: 1,
      meanDurationMs: 850,
      maxDurationMs: 1200,
      meanFirstTokenMs: 200,
      tokensPerSecond: 25.5,
      costUsd: "0.003",
      costPerCallUsd: "0.0015",
      costComplete: false,
    },
  ],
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

  it("shows the answer feedback as a card only when there are ratings, outside the KPI strip", () => {
    expect(ready().metrics.feedback).toBeUndefined();
    const rated = ready({ metrics: { ...metrics, feedback: { positive: 3, negative: 1 } } });
    expect(rated.metrics.feedback).toEqual({
      title: "Valoración de respuestas",
      label: "Respuestas útiles",
      value: "75 %",
      delta: "Útiles: 3 · No útiles: 1",
    });
    const html = renderToStaticMarkup(createElement(BotInsights, block({ metrics: { ...metrics, feedback: { positive: 3, negative: 1 } } })));
    expect(html).toContain("Valoración de respuestas");
    expect(html).toContain("Respuestas útiles");
    expect(html).toContain("Útiles: 3 · No útiles: 1");
    const one = ready({ metrics: { ...metrics, feedback: { positive: 1, negative: 1 } } });
    expect(one.metrics.feedback?.delta).toBe("Útiles: 1 · No útiles: 1");
    expect(html.match(/--bc-cols:/g)).toHaveLength(1);
    expect(html).toContain("--bc-cols:5");
    expect(html).not.toContain("--bc-cols:6");
    expect(renderToStaticMarkup(createElement(BotInsights, block()))).not.toContain("Valoración de respuestas");
  });

  it("keeps the KPI strip at six columns with analysis, saved time and feedback, and does not round 100% over a negative", () => {
    const full = { ...metrics, timeSavedMinutes: 60, feedback: { positive: 199, negative: 1 } };
    const view = ready({ metrics: full });
    expect(view.metrics.feedback?.value).toContain("99,5");
    expect(view.metrics.feedback?.value).not.toContain("100");
    expect(view.metrics.feedback?.title).toBe("Valoración de respuestas");
    const html = renderToStaticMarkup(createElement(BotInsights, block({ metrics: full })));
    expect(html.match(/--bc-cols:/g)).toHaveLength(1);
    expect(html).toContain("--bc-cols:6");
    expect(html).not.toContain("--bc-cols:7");
    expect(html).toContain("Valoración de respuestas");
    const almost = ready({ metrics: { ...metrics, feedback: { positive: 1999, negative: 1 } } });
    expect(almost.metrics.feedback?.value).toContain("99,9");
    expect(almost.metrics.feedback?.value).not.toContain("100");
    const clean = ready({ metrics: { ...metrics, feedback: { positive: 3, negative: 0 } } });
    expect(clean.metrics.feedback?.value).toContain("100");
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

const tool = (kind: "http" | "mcp", name: string) => ({ kind, name }) as ToolSummary;
/** The block's markup, with its no-break spaces as plain ones. */
const html = (over: Parameters<typeof block>[0]) => renderToStaticMarkup(createElement(BotInsights, block(over))).replaceAll("\u00a0", " ");

describe("the time a bot saved in the month", () => {
  const month: BotTimeSaved = {
    tools: [
      { name: "book_workshop", uses: 3, reported: 0, minutes: 0 },
      { name: "check_stock", uses: 12, reported: 12, minutes: 24 },
      { name: "crm_search", uses: 8, reported: 0, minutes: 0 },
      { name: "old_name", uses: 2, reported: 1, minutes: 60 },
      { name: "search_knowledge", uses: 40, reported: 0, minutes: 0 },
    ],
    contacts: { uses: 4, reported: 4, minutes: 20 },
  };
  const tools = [tool("http", "check_stock"), tool("http", "book_workshop"), tool("http", "never_used"), tool("mcp", "crm_search")];
  const silent: BotTimeSaved = { tools: month.tools.filter((one) => one.reported === 0), contacts: { uses: 4, reported: 0, minutes: 0 } };
  const saved = { ...metrics, timeSavedMinutes: 104 };

  it("is a figure marked as an estimate for both, and no figure at zero", () => {
    for (const admin of [true, false]) {
      expect(html({ admin, metrics: saved })).toContain("1 h 44 min");
      expect(html({ admin, metrics: saved })).toContain("Estimación del trabajo que evita el asistente");
      expect(html({ admin })).not.toContain("Tiempo ahorrado");
    }
  });

  it("lists for the admin what reported, and the webhooks in use that did not, in words; never the built-ins nor the MCP tools", () => {
    const { timeSaved } = block({ admin: true, metrics: saved, timeSaved: { month, tools } });
    if (timeSaved?.state !== "ready") throw new Error(timeSaved?.state);
    expect(timeSaved.rows.map((row) => [row.name, row.uses, row.reported, row.saved.replaceAll("\u00a0", " ")])).toEqual([
      ["old_name", "2", "1", "1 h"],
      ["check_stock", "12", "12", "24 min"],
      ["book_workshop", "3", "0", "No informa"],
      ["Contactos enviados al webhook", "4", "4", "20 min"],
    ]);
    expect(timeSaved.total).toEqual({ uses: "21", reported: "17", saved: "1\u00a0h 44\u00a0min" });
    expect(html({ admin: true, metrics: saved, timeSaved: { month, tools } })).toContain("book_workshop");
  });

  it("has no table when nothing reported, and has one when what it reported is zero", () => {
    expect(block({ admin: true, timeSaved: { month: silent, tools } }).timeSaved).toBeUndefined();
    const zero = { ...silent, contacts: { uses: 4, reported: 1, minutes: 0 } };
    expect(html({ admin: true, timeSaved: { month: zero, tools } })).toContain("Tiempo ahorrado por herramienta");
  });

  it("says in its place that it could not be read, and keeps the rest of the month", () => {
    const failed = html({ admin: true, metrics: saved, timeSaved: null });
    expect(failed).toContain("No se ha podido leer el tiempo ahorrado por herramienta.");
    expect(failed).toContain("Por apariencia");
    expect(failed).toContain('href="/bots/b1?month=2026-11"');
  });

  it("gives a client user neither the table nor its words, even when the page passes it", () => {
    const client = { admin: false, metrics: saved, timeSaved: { month, tools } };
    expect(JSON.stringify(block(client))).not.toMatch(/check_stock|old_name|book_workshop|por herramienta|No informa|X-BubbleChat/);
    // Nor when the block carries it: the template paints it for the admin alone.
    const carried = { ...block({ ...client, admin: true }), showCost: false };
    expect(renderToStaticMarkup(createElement(BotInsights, carried))).not.toMatch(/check_stock|por herramienta/);
  });
});

describe("the model metrics card", () => {
  it("is given to the admin and painted with the table and its total", () => {
    const { modelMetrics: view } = block({ admin: true, modelMetrics });
    expect(view?.state).toBe("ready");
    const metricHtml = renderToStaticMarkup(createElement(BotInsights, block({ admin: true, modelMetrics }))).replaceAll("\u00a0", " ");
    for (const text of ["Métricas de modelo", "openai/gpt-x", "≥", "Tiempos medidos en 2 de 3 llamadas"]) expect(metricHtml).toContain(text);
    const captionAt = metricHtml.indexOf("Métricas de modelo</caption>");
    expect(captionAt).toBeGreaterThan(-1);
    const tableStart = metricHtml.lastIndexOf("<table", captionAt);
    const modelTable = metricHtml.slice(tableStart, metricHtml.indexOf("</table>", captionAt));
    const footer = modelTable.slice(modelTable.indexOf("<tfoot>"), modelTable.indexOf("</tfoot>"));
    expect(footer).toContain("Total");
    expect(footer).toContain("≥");
    expect(modelTable.slice(modelTable.indexOf("<tbody>"), modelTable.indexOf("</tbody>"))).not.toContain(">Total<");
  });

  it("is never given to a client user, even if the page passes it", () => {
    expect(block({ admin: false, modelMetrics }).modelMetrics).toBeUndefined();
    const carried = { ...block({ admin: true, modelMetrics }), showCost: false };
    const carriedHtml = renderToStaticMarkup(createElement(BotInsights, carried));
    expect(carriedHtml).not.toMatch(/Métricas de modelo|openai\/gpt-x|Tiempos medidos|Latencia media/);
  });

  it("stays when the month's figures are empty or failed, and has its own retry", () => {
    const quiet = { ...metrics, totals: figures(), byAppearance: {}, insights: none };
    const empty = renderToStaticMarkup(createElement(BotInsights, block({ admin: true, metrics: quiet, modelMetrics })));
    expect(empty).toContain("Métricas de modelo");

    const failed = renderToStaticMarkup(createElement(BotInsights, block({ admin: true, metrics: null, modelMetrics })));
    expect(failed).toContain("No se ha podido leer el resumen del mes.");
    expect(failed).toContain("Métricas de modelo");

    const ownError = renderToStaticMarkup(createElement(BotInsights, block({ admin: true, modelMetrics: null }))).replaceAll("\u00a0", " ");
    expect(ownError).toContain("No se han podido leer las métricas de modelo.");
    expect(ownError).toContain('href="/bots/b1?month=2026-11"');
    expect(ownError).toContain("Por apariencia");
  });
});
