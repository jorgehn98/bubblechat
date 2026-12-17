// What a client user's pages may know about money (0013): the month's total, its forecast and the previous
// months, from `billing.clientTotal` alone. No admin read of billing or infrastructure is ever made for them.
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const billing = vi.hoisted(() => ({
  clientTotal: vi.fn<Double>(),
  breakdown: vi.fn<Double>(),
  clientBreakdown: vi.fn<Double>(),
  toInstanceCurrency: vi.fn<Double>(),
  instanceBilling: vi.fn<Double>(),
  clientPricing: vi.fn<Double>(),
}));
const models = vi.hoisted(() => ({ usageByConversation: vi.fn<Double>(), callsOfConversation: vi.fn<Double>(), botSpendCap: vi.fn<Double>(), botModelMetrics: vi.fn<Double>() }));
const infra = vi.hoisted(() => ({ connection: vi.fn<Double>(), projects: vi.fn<Double>(), sources: vi.fn<Double>(), priceTable: vi.fn<Double>() }));
const analytics = vi.hoisted(() => ({
  conversationAnalyses: vi.fn<Double>(),
  listAnalyses: vi.fn<Double>(),
  analyticsSettings: vi.fn<Double>(),
  analyticsStatus: vi.fn<Double>(),
}));
const metrics = vi.hoisted(() => ({ botMetrics: vi.fn<Double>(), botTimeSaved: vi.fn<Double>(), clientMetrics: vi.fn<Double>() }));
const tools = vi.hoisted(() => ({ listTools: vi.fn<Double>() }));
const conversations = vi.hoisted(() => ({ listConversations: vi.fn<Double>() }));
const auth = vi.hoisted(() => ({ scope: {} as { kind: "admin" | "client"; userId: string; clientId?: string } }));

vi.mock("@/cores/billing", () => billing);
vi.mock("@/crosscut/metrics", () => metrics);
vi.mock("@/cores/analytics", () => ({
  ...analytics,
  ANALYTICS_LIMITS: { windowDays: 7 },
  SENTIMENTS: ["negative", "neutral", "positive"],
  AnalyticsStoreError: class extends Error {},
}));
vi.mock("@/cores/infra", () => infra);
vi.mock("./_auth/access", () => ({ requireScope: async () => ({ scope: auth.scope, account: { name: "Marta" } }) }));
vi.mock("./_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("@/cores/clients", () => ({ getClient: async () => ({ id: "c1", name: "Ciclos Alameda" }) }));
vi.mock("@/cores/bots", () => ({
  listBots: async () => ({ items: [{ id: "b1", name: "Faro", clientId: "c1", status: "active" }], total: 1 }),
  getBot: async () => ({ id: "b1", name: "Faro", clientId: "c1", status: "active" }),
  getAgentSettings: vi.fn<Double>(),
}));
vi.mock("@/cores/appearances", () => ({
  appearancesOfBots: async () => ({}),
  listAppearances: async () => ({ items: [], total: 0 }),
  getAppearance: async () => null,
}));
vi.mock("@/cores/conversations", () => ({
  ConversationsStoreError: class extends Error {},
  countConversations: async () => ({ b1: 16 }),
  ...conversations,
  retentionFor: vi.fn<Double>(),
  deleteConversation: vi.fn<Double>(),
  transcript: async () => ({
    conversation: {
      id: "v1",
      botId: "b1",
      appearanceId: "a1",
      question: "Hola",
      startedAt: new Date("2026-12-08T09:00:00Z"),
      lastMessageAt: new Date("2026-12-08T09:00:00Z"),
      language: "es",
      messageCount: 0,
    },
    messages: [],
    truncated: false,
    toolCalls: [],
    toolCallCount: 0,
  }),
}));
vi.mock("@/cores/models", () => ({ ...models, MODELS_CATALOGUE_URL: "https://example.com" }));
vi.mock("@/cores/catalogue", () => ({ getCatalogue: vi.fn<Double>() }));
vi.mock("@/cores/knowledge", () => ({ getOverview: vi.fn<Double>() }));
vi.mock("@/cores/leads", () => ({ getForm: vi.fn<Double>() }));
vi.mock("@/cores/tools", () => tools);
vi.mock("./bots/[id]/mcp/_list", () => ({ mcpRows: () => [] }));
vi.mock("./bots/[id]/tools/_list", () => ({ webhookRows: () => [] }));
vi.mock("./conversations/[id]/actions", () => ({ deleteConversationAction: async () => {} }));
vi.mock("./bots/[id]/actions", () => ({ botAgentAction: async () => ({}) }));
vi.mock("./bots/[id]/retention-actions", () => ({ retentionAction: async () => ({}) }));
vi.mock("./bots/[id]/RetentionScreen", () => ({ RetentionScreen: () => null }));
type BotProps = { tab: string; agent?: unknown; settings?: unknown; links: { settings?: string }; insights?: unknown };
const botScreen = vi.hoisted(() => vi.fn<(props: BotProps) => null>(() => null));
vi.mock("./bots/[id]/BotDetailScreen", () => ({ BotDetailScreen: botScreen }));

import { BotInsights, type BotInsightsProps } from "@/ui/templates/bot/BotInsights";
import { ConversationList, type ConversationListTexts, type ConversationRow } from "@/ui/templates/conversations/ConversationList";

import BotPage from "./bots/[id]/page";
import ConversationPage from "./conversations/[id]/page";
import ConversationsPage from "./conversations/page";
import Home from "./page";

const ADMIN_ONLY = [
  billing.breakdown,
  billing.clientBreakdown,
  billing.toInstanceCurrency,
  billing.instanceBilling,
  billing.clientPricing,
  ...Object.values(models),
  ...Object.values(infra),
  analytics.analyticsSettings,
  metrics.botTimeSaved,
  tools.listTools,
];
const call = {
  at: new Date("2026-12-08T09:00:01Z"),
  step: 0,
  purpose: "chat",
  model: "vendor/secret-model",
  provider: "Secret Provider",
  inputTokens: 1200,
  outputTokens: 300,
  costUsd: "0.036800000000",
  costState: "known",
  outcome: "completed",
};
const usage = { calls: 1, models: ["vendor/secret-model"], inputTokens: 1200, outputTokens: 300, costUsd: "0.036800000000", costComplete: true };
const transcriptPage = () => render(ConversationPage({ params: Promise.resolve({ id: "v1" }) }));
const listPage = (query: Record<string, string> = {}) => render(ConversationsPage({ searchParams: Promise.resolve(query) }));

const summary = (id: string) => ({
  id,
  botId: "b1",
  appearanceId: "a1",
  question: "Hola",
  answer: null,
  messageCount: 2,
  lastMessageAt: new Date("2026-12-08T09:00:00Z"),
});
/** An analysis that also carries the model and its cost, as a core bug would. */
const analysis = {
  conversationId: "v1",
  analyzedAt: new Date("2026-12-08T10:00:00Z"),
  summaryEs: "Preguntó por un envío.",
  summaryEn: "Asked about a shipment.",
  intent: "order_status",
  topics: ["envíos"],
  sentiment: "neutral",
  resolution: "unresolved",
  unanswered: ["¿Cuándo llega?"],
  flag: "human_requested",
  model: "vendor/secret-analysis-model",
  costUsd: "0.036800000000",
};

/** A `clientTotal` that also carries a breakdown, as a core bug would: only the client's figures may be painted. */
const total = {
  currency: "EUR",
  taxes: "excluded",
  month: "2026-12-01",
  today: "2026-12-08",
  daysElapsed: 8,
  daysInMonth: 31,
  toDate: "104.36",
  forecast: "108.41",
  missing: null,
  previous: [{ month: "2026-11-01", currency: "EUR", total: "112.48", provisional: true, missing: null }],
  freshness: { reconciledThrough: "2026-12-07" },
  fee: "100.00",
  infra: "1.40",
  ai: "2.11",
  commission: "0.12",
  margin: "0.73",
  amounts: { fee: "100.00", infra: "1.40", ai: "2.11", commission: "0.12", margin: "0.73" },
};

/** Where a bot's saved time comes from, by the internal names of its tools. */
const timeSaved = { tools: [{ name: "secret_tool", uses: 3, reported: 3, minutes: 95 }], contacts: { uses: 0, reported: 0, minutes: 0 } };

/** A bot's month, with the money and the tools a core bug would add to it. */
const month = {
  month: "2026-12-01",
  totals: { conversations: 16, messages: 98, contacts: 4, inputTokens: 80000, outputTokens: 6200, costUsd: "2.11" },
  timeSavedMinutes: 95,
  feedback: { positive: 0, negative: 0 },
  timeSaved,
  byBot: {},
  byAppearance: {},
  insights: {
    analyzed: 14,
    resolved: 9,
    unresolved: 3,
    unclear: 2,
    resolvedPercent: 75,
    sentiment: { negative: 2, neutral: 7, positive: 5 },
    sentimentMean: 0.21,
    topIntents: [{ intent: "price", count: 3 }],
    flagged: 3,
    withUnanswered: 5,
  },
};
/** The bot's summary as the client component receives it (its RSC payload) and as the block paints it. */
const botSummary = async () => {
  await render(BotPage({ params: Promise.resolve({ id: "b1" }), searchParams: Promise.resolve({}) }));
  const props = botScreen.mock.calls.at(-1)?.[0];
  return { payload: JSON.stringify(props), html: renderToStaticMarkup(<BotInsights {...(props?.insights as BotInsightsProps)} />) };
};

/** The bot's recent conversations as its card paints them. */
const botRecent = async () => {
  await render(BotPage({ params: Promise.resolve({ id: "b1" }), searchParams: Promise.resolve({}) }));
  const props = botScreen.mock.calls.at(-1)?.[0] as unknown as { recent: ConversationRow[]; texts: { conversation: ConversationListTexts } };
  return renderToStaticMarkup(<ConversationList rows={props.recent} texts={props.texts.conversation} />);
};

const modelMetrics = {
  month: "2026-12-01",
  totals: { calls: 1, failed: 0, durationSamples: 1, firstTokenSamples: 1, meanDurationMs: 420, maxDurationMs: 420, meanFirstTokenMs: 150, tokensPerSecond: 40, costUsd: "0.001", costPerCallUsd: "0.001", costComplete: true },
  byModel: [
    { model: "vendor/model-x", calls: 1, failed: 0, durationSamples: 1, firstTokenSamples: 1, meanDurationMs: 420, maxDurationMs: 420, meanFirstTokenMs: 150, tokensPerSecond: 40, costUsd: "0.001", costPerCallUsd: "0.001", costComplete: true },
  ],
};

const render = async (page: Promise<unknown>) => renderToStaticMarkup((await page) as ReactElement);

beforeEach(() => {
  vi.clearAllMocks();
  auth.scope = { kind: "client", userId: "u1", clientId: "c1" };
  billing.clientTotal.mockResolvedValue(total);
  billing.toInstanceCurrency.mockResolvedValue({ kind: "ok", amount: "0.033973", currency: "EUR" });
  // A cost there is to leak: a page that read it would paint it.
  models.usageByConversation.mockResolvedValue(new Map([["v1", usage]]));
  models.callsOfConversation.mockResolvedValue({ calls: [call], truncated: false });
  conversations.listConversations.mockResolvedValue({ items: [summary("v1"), summary("v2")], total: 2, nextCursor: null });
  analytics.conversationAnalyses.mockResolvedValue([analysis]);
  analytics.listAnalyses.mockResolvedValue({ items: [analysis], total: 1, nextCursor: null });
  analytics.analyticsStatus.mockResolvedValue({ enabled: true, idleMinutes: 30 });
  metrics.botMetrics.mockResolvedValue(month);
  metrics.botTimeSaved.mockResolvedValue(timeSaved);
  tools.listTools.mockResolvedValue([{ kind: "http", name: "secret_tool" }]);
  // The bot's own figure differs from the client's total, so the one beside it can be told apart.
  metrics.clientMetrics.mockResolvedValue({ ...month, byBot: { b1: { ...month.totals, conversations: 7 } } });
  billing.clientBreakdown.mockResolvedValue({ currency: "EUR", missing: null, amounts: { ai: "2.11" }, splits: { byBot: [{ key: "b1", amount: "2.11" }] } });
  models.botModelMetrics.mockResolvedValue(modelMetrics);
});

describe("a client user's money", () => {
  it("is the home's total, forecast and previous months, and nothing of the breakdown", async () => {
    const html = await render(Home());
    for (const amount of ["104,36", "108,41", "112,48"]) expect(html).toContain(`${amount} €`);
    expect(html).toContain("Estimación de consumo, no es una factura. Impuestos no incluidos.");
    for (const amount of ["100,00", "1,40", "2,11", "0,12", "0,73"]) expect(html).not.toContain(amount);
    expect(html).not.toMatch(/cuota|infraestructura|\bIA\b|margen|comisi[oó]n/i);
    expect(billing.clientTotal).toHaveBeenCalledWith(auth.scope, { clientId: "c1" });
    // The month's figures, of its own client, in one call.
    expect(metrics.clientMetrics.mock.calls).toEqual([[auth.scope, { clientId: "c1", month: expect.stringMatching(/^\d{4}-\d{2}-01$/) }]]);
    expect(html).toContain("Con preguntas sin respuesta");
    // The month's conversations beside the bot are its own.
    const row = html.match(/<tr[^>]*>(?:(?!<\/tr>).)*Faro(?:(?!<\/tr>).)*<\/tr>/)?.[0];
    expect(row).toMatch(/>7</);
    expect(row).not.toMatch(/>16</);
    for (const read of ADMIN_ONLY) expect(read).not.toHaveBeenCalled();
  });

  it("keeps the money card and the bots when the month's figures cannot be read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    metrics.clientMetrics.mockRejectedValue(new Error("boom"));
    const html = await render(Home());
    expect(html).toContain("No se han podido leer las cifras del mes.");
    expect(html).toContain("104,36");
    expect(html).toContain("Faro");
    log.mockRestore();
  });

  it("says a total it cannot compute with a dash and a reason that names no part of the cost", async () => {
    billing.clientTotal.mockResolvedValue({ ...total, toDate: null, forecast: null, missing: "unavailable" });
    const html = await render(Home());
    expect(html).toContain("Faltan datos para calcular el total");
    expect(html).not.toMatch(/infraestructura|Railway|0,00/i);
  });

  it("keeps the home when the total cannot be read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    billing.clientTotal.mockRejectedValue(new Error("boom"));
    const html = await render(Home());
    expect(html).toContain("No se ha podido leer el consumo del mes");
    expect(html).toContain("Faro");
    log.mockRestore();
  });

  it("reads no cost on the bot's page or in a transcript", async () => {
    // Asking for the admin's tab changes nothing: the summary, with nothing of the admin's.
    await render(BotPage({ params: Promise.resolve({ id: "b1" }), searchParams: Promise.resolve({ tab: "settings" }) }));
    const props = botScreen.mock.calls[0]?.[0];
    expect(props?.tab).toBe("summary");
    expect([props?.agent, props?.settings, props?.links.settings]).toEqual([undefined, undefined, undefined]);
    const html = await transcriptPage();
    expect(html).not.toMatch(/secret-model|0,036|0,033|US\$|en créditos/);
    for (const read of ADMIN_ONLY) expect(read).not.toHaveBeenCalled();
  });

  it("is not in the conversations list or a transcript with analyses", async () => {
    const list = await listPage();
    for (const text of ["Sin resolver", "Estado de un pedido", "Pidió hablar con una persona"]) expect(list).toContain(text);
    // One read for the whole page, with the client's scope.
    expect(analytics.conversationAnalyses.mock.calls).toEqual([[auth.scope, ["v1", "v2"]]]);

    const detail = await transcriptPage();
    for (const text of ["Preguntó por un envío.", "¿Cuándo llega?", "Neutro"]) expect(detail).toContain(text);

    for (const html of [list, detail]) expect(html).not.toMatch(/secret|0,0\d|0\.036|€|US\$|coste|estimaci/i);
    for (const read of ADMIN_ONLY) expect(read).not.toHaveBeenCalled();
  });

  it("is not in the analysis tabs either", async () => {
    for (const tab of ["unresolved", "flagged"]) {
      const html = await listPage({ tab });
      expect(html).toContain("Pidió hablar con una persona");
      expect(html).not.toMatch(/secret|0,0\d|0\.036|€|US\$|coste|estimaci/i);
    }
    for (const read of ADMIN_ONLY) expect(read).not.toHaveBeenCalled();
  });

  it("is there for the admin in the list", async () => {
    auth.scope = { kind: "admin", userId: "u0" };
    expect(await listPage()).toContain("0,0368\u00a0US$");
  });

  it("is not in a bot's month, neither painted nor sent to the page", async () => {
    const { payload, html } = await botSummary();
    expect(html).toContain("Intenciones principales");
    for (const text of [payload, html]) expect(text).not.toMatch(/2,11|2\.11|secret|0\.036|0,036|US\$|€|IA a coste|Coste del mes|OpenRouter|Métricas de modelo|vendor\/model-x|Latencia media/);
    for (const read of ADMIN_ONLY) expect(read).not.toHaveBeenCalled();
  });

  it("gives the admin the model metrics of the month, read after the saved time", async () => {
    auth.scope = { kind: "admin", userId: "u0" };
    const { html, payload } = await botSummary();
    expect(html).toContain("Métricas de modelo");
    expect(html).toContain("vendor/model-x");
    expect(payload).toContain("Métricas de modelo");
    expect(models.botModelMetrics).toHaveBeenCalledWith(auth.scope, { botId: "b1", month: expect.stringMatching(/^\d{4}-\d{2}-01$/) });
    expect(metrics.botMetrics.mock.invocationCallOrder[0]).toBeLessThan(metrics.botTimeSaved.mock.invocationCallOrder[0]!);
    expect(metrics.botTimeSaved.mock.invocationCallOrder[0]).toBeLessThan(models.botModelMetrics.mock.invocationCallOrder[0]!);
  });

  it("keeps the rest of the bot summary when the model metrics cannot be read", async () => {
    auth.scope = { kind: "admin", userId: "u0" };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    models.botModelMetrics.mockRejectedValue(new Error("boom"));
    const { html } = await botSummary();
    expect(html).toContain("No se han podido leer las métricas de modelo.");
    expect(html).toContain("Intenciones principales");
    log.mockRestore();
  });

  it("comes with the time the assistant saved, and with the names of its tools neither painted nor sent to the page", async () => {
    const home = await render(Home());
    const { payload, html } = await botSummary();
    for (const painted of [home, html]) expect(painted.replaceAll("\u00a0", " ")).toMatch(/Tiempo ahorrado.*1 h 35 min.*Estimación del trabajo/);
    for (const text of [home, payload, html]) expect(text).not.toMatch(/secret_tool|por herramienta|No informa|X-BubbleChat/);
    for (const read of [metrics.botTimeSaved, tools.listTools]) expect(read).not.toHaveBeenCalled();
  });

  it("reads the admin's saved time by tool once the month's figures are in, not beside them (MET-D5)", async () => {
    auth.scope = { kind: "admin", userId: "u0" };
    const { promise, resolve } = Promise.withResolvers<typeof month>();
    metrics.botMetrics.mockReturnValue(promise);
    const painted = botSummary();
    // The page's other reads are under way and only the figures are missing.
    await vi.waitFor(() => expect(billing.clientBreakdown).toHaveBeenCalled());
    await new Promise((done) => setImmediate(done));
    expect(metrics.botTimeSaved).not.toHaveBeenCalled();
    resolve(month);
    expect((await painted).html).toContain("secret_tool");
  });

  it("gives the admin the saved time by tool, whose failure leaves the rest of the page", async () => {
    auth.scope = { kind: "admin", userId: "u0" };
    expect((await botSummary()).html).toContain("secret_tool");

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    metrics.botTimeSaved.mockRejectedValue(new Error("boom"));
    const { html } = await botSummary();
    expect(html).toContain("No se ha podido leer el tiempo ahorrado por herramienta.");
    for (const text of ["2,11\u00a0€", "Tiempo ahorrado", "Intenciones principales"]) expect(html).toContain(text);
    log.mockRestore();
  });

  it("keeps the analysis pills of the bot's recent conversations, from one read whose failure only loses them", async () => {
    const html = await botRecent();
    for (const text of ["Sin resolver", "Estado de un pedido", "Marcada", "Pidió hablar con una persona"]) expect(html).toContain(text);
    expect(analytics.conversationAnalyses.mock.calls).toEqual([[auth.scope, ["v1", "v2"]]]);

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    analytics.conversationAnalyses.mockRejectedValue(new Error("boom"));
    const without = await botRecent();
    expect(without).toContain('href="/conversations/v1"');
    expect(without).not.toMatch(/Sin resolver|Estado de un pedido|Marcada/);
    log.mockRestore();
  });

  it("is there for the admin on the same bot", async () => {
    auth.scope = { kind: "admin", userId: "u0" };
    const { html } = await botSummary();
    for (const text of ["Coste del mes", "IA a coste", "2,11\u00a0€"]) expect(html).toContain(text);
  });

  it("is there for the admin on the same transcript", async () => {
    auth.scope = { kind: "admin", userId: "u0" };
    const html = await transcriptPage();
    for (const text of ["secret-model", "0,033973", "0,0368\u00a0US$ en créditos"]) expect(html).toContain(text);
    // Each model request with the provider that answered and its own cost.
    expect(html).toContain("Llamadas al modelo");
    expect(html.match(/<tr[^>]*>(?:(?!<\/tr>).)*Secret Provider(?:(?!<\/tr>).)*<\/tr>/)?.[0]).toMatch(/vendor\/secret-model.*Secret Provider.*0,0368\u00a0US\$/);
    expect(models.callsOfConversation).toHaveBeenCalledWith(auth.scope, "v1");
  });

  it("is not what the admin lands on", async () => {
    auth.scope = { kind: "admin", userId: "u0" };
    await expect(Home()).rejects.toThrow("redirect /clients");
    expect(billing.clientTotal).not.toHaveBeenCalled();
  });
});
