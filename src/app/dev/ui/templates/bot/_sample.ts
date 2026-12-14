import { timeSavedKpi } from "@/app/(panel)/_time-saved";
import { timeSavedBreakdown, type TimeSavedRead } from "@/app/(panel)/bots/[id]/_time-saved";
import type { BotSpendCap } from "@/cores/models";
import type { ToolSummary } from "@/cores/tools";
import { dictionary } from "@/platform/i18n";
import type { BotInsightsView, InsightRow, TimeSavedBreakdown } from "@/ui/templates/bot/BotInsights";

import type { Lang } from "../../_copy";
import { count, euro } from "../../_sample";
import { appearances } from "../_sample-b";
import { analysisWords } from "../conversations/_copy";
import type { IntentKey } from "../conversations/_copy";

export { appearances, faroConversations } from "../_sample-b";

/** Six appearances, to see the header with more than it can show. */
export const manyAppearances = [
  ...appearances,
  { id: "alameda-tienda", name: "Ciclos Alameda Tienda", domain: "tienda.ciclosalameda.example", coat: "#0f766e", conversations30d: 12 },
  { id: "alameda-taller", name: "Ciclos Alameda Taller", domain: "taller.ciclosalameda.example", coat: "#b45309", conversations30d: 5 },
  { id: "alameda-blog", name: "Ciclos Alameda Blog", domain: "blog.ciclosalameda.example", coat: "#4338ca", conversations30d: 2 },
] as const;

export const kpiValues: Array<{ value: number; unit?: string }> = [{ value: 14 }, { value: 79, unit: "%" }, { value: 2 }, { value: 23 }];

/** The gallery links nowhere real: the panel passes the models core's own URL. */
export const MODELS_URL = "https://example.com/models";
export const PROVIDERS_URL = "https://example.com/models/providers";

export const agentValues = {
  systemPrompt:
    "Eres Faro, el asistente de {{brand_name}}. Respondes en {{language}} a ciclistas y talleres sobre bicicletas y accesorios: stock, precios sin IVA, manuales y montaje a medida.\n\nUsa las herramientas para consultar el catálogo (por ejemplo CASC-URB-M o EBIKE-KIT-250) y no inventes referencias. Si no sabes algo, ofrece pasar la consulta al equipo.",
  model: "deepseek/deepseek-v4.1-flash-1017",
  fallbackModels: ["qwen/qwen4-35b-a3b", "meta/muse-ember-1.1:free"],
  zdr: false,
  // No provider pinned: OpenRouter chooses.
  provider: "",
  providerMode: "prefer" as const,
  imageHosts: "",
  // The optional settings are off by default: empty fields.
  reasoningEffort: "",
  maxOutputTokens: "",
  turnTimeoutSeconds: "",
  toolTimeoutSeconds: "",
  maxSteps: "",
  maxToolCalls: "",
  historyMessages: "",
  mcpConcurrentCalls: "",
};

/**
 * The Ajustes tab's spend card in each of its states, as the core's read returns it (decimal text), so the
 * gallery goes through the same formatting as the panel.
 */
export const spendStates = {
  "spend-none": { monthlyUsd: null, hourlyUsd: null, spentMonthUsd: "3.201200000000", spentHourUsd: "0.120000000000", pendingCalls: 0, state: "none" },
  "spend-ok": { monthlyUsd: "25.0000", hourlyUsd: "2.5000", spentMonthUsd: "6.401200000000", spentHourUsd: "0.120000000000", pendingCalls: 0, state: "ok" },
  "spend-near": { monthlyUsd: "25.0000", hourlyUsd: "2.5000", spentMonthUsd: "21.300000000000", spentHourUsd: "0.450000000000", pendingCalls: 0, state: "near" },
  "spend-reached": { monthlyUsd: "25.0000", hourlyUsd: "2.5000", spentMonthUsd: "25.870000000000", spentHourUsd: "1.100000000000", pendingCalls: 0, state: "reached" },
  "spend-pending": { monthlyUsd: "12.5000", hourlyUsd: "1.2500", spentMonthUsd: "4.800000000000", spentHourUsd: "0.200000000000", pendingCalls: 3, state: "ok" },
} as const satisfies Record<string, BotSpendCap>;

/** Tokens in a column: always grouped, because es-ES leaves 4-digit numbers bare ("9800" next to "61.300"). */
const tokens = (lang: Lang, n: number) => new Intl.NumberFormat(lang === "es" ? "es-ES" : "en-GB", { useGrouping: "always" }).format(n);

const pct = (lang: Lang, n: number) => new Intl.NumberFormat(lang === "es" ? "es-ES" : "en-GB", { style: "percent" }).format(n / 100);

/** A share of `total` as the platform i18n will deliver it (a whole percent). */
const share = (lang: Lang, n: number, total: number) => pct(lang, Math.round((n / total) * 100));

/** The headline figures of Faro's December: the bot's summary and the client's home KPIs both read these. */
export const summary = { conversations: 16, contacts: 4, resolvedPct: 75, unanswered: 5, timeSavedMinutes: 190 } as const;

/** Where those minutes come from, as the admin's reads return it: one webhook in use does not report. */
const timeSavedRead: TimeSavedRead = {
  month: {
    tools: [
      { name: "check_stock", uses: 18, reported: 18, minutes: 90 },
      { name: "book_workshop", uses: 3, reported: 0, minutes: 0 },
      { name: "send_datasheet", uses: 7, reported: 6, minutes: 60 },
    ],
    contacts: { uses: summary.contacts, reported: summary.contacts, minutes: 40 },
  },
  tools: [{ kind: "http", name: "book_workshop" } as ToolSummary],
};

/** The admin's table of the saved time; `null` is a read that failed. */
export const timeSavedSample = (lang: Lang, retryHref: string, failed: boolean): TimeSavedBreakdown | undefined =>
  timeSavedBreakdown(lang, dictionary(lang), failed ? null : timeSavedRead, retryHref);

/**
 * December 2026 of Faro as `metrics.botMetrics` and `analytics.botInsights` return it, already worded: 16
 * conversations (the canonical figure of the money sample), 14 of them analysed, 9 resolved, 3 unresolved and 2 unclear
 * (so 9 of 12 = 75 %), mean sentiment (5 − 2) / 14 = 0,21.
 */
export function insightsReady(lang: Lang, links: { flagged: string; unresolved: string; unanswered: string }, showCost: boolean): Extract<BotInsightsView, { state: "ready" }> {
  const words = analysisWords[lang];
  const analysed = 14;
  const rows = (entries: Array<[string, string, number]>): InsightRow[] =>
    entries.map(([key, label, n]) => ({ key, label, count: count(lang, n), share: share(lang, n, analysed) }));
  const intents: Array<[IntentKey, number]> = [
    ["product_info", 4],
    ["price", 3],
    ["availability", 2],
    ["technical", 2],
    ["contact_request", 1],
    ["complaint", 1],
    ["other", 1],
  ];
  return {
    state: "ready",
    metrics: {
      conversations: count(lang, summary.conversations),
      contacts: count(lang, summary.contacts),
      timeSaved: timeSavedKpi(lang, dictionary(lang), summary.timeSavedMinutes),
      appearances: [
        { id: "alameda", name: appearances[0].name, coat: appearances[0].coat, conversations: count(lang, 11), messages: count(lang, 64), contacts: count(lang, 3), tokens: tokens(lang, 61_300) },
        { id: "pedalea", name: appearances[1].name, coat: appearances[1].coat, conversations: count(lang, 3), messages: count(lang, 20), contacts: count(lang, 1), tokens: tokens(lang, 15_100) },
        { id: "rutas", name: appearances[2].name, coat: appearances[2].coat, conversations: count(lang, 2), messages: count(lang, 14), contacts: count(lang, 0), tokens: tokens(lang, 9_800) },
      ],
      total: { conversations: count(lang, summary.conversations), messages: count(lang, 98), contacts: count(lang, summary.contacts), tokens: tokens(lang, 86_200) },
    },
    analysis: {
      state: "ready",
      analyzed: lang === "es" ? "14 de 16 conversaciones analizadas" : "14 of 16 conversations analysed",
      resolvedPct: count(lang, summary.resolvedPct),
      unclear: count(lang, 2),
      unanswered: count(lang, summary.unanswered),
      sentiment: {
        words: lang === "es" ? "Algo positivo" : "Slightly positive",
        figure: new Intl.NumberFormat(lang === "es" ? "es-ES" : "en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(0.21),
        rows: rows([
          ["negative", words.sentiments.negative, 2],
          ["neutral", words.sentiments.neutral, 7],
          ["positive", words.sentiments.positive, 5],
        ]),
      },
      intents: rows(intents.map(([key, n]) => [key, words.intents[key], n])),
      attention: {
        flagged: { count: count(lang, 3), href: links.flagged },
        unresolved: { count: count(lang, 3), href: links.unresolved },
        unanswered: { count: count(lang, summary.unanswered), href: links.unanswered },
      },
    },
    // The bot's AI at cost, without the OpenRouter fee: the canonical money sample's.
    cost: showCost ? euro(lang, 2.11) : undefined,
  };
}

/** The metrics without analysis, for the two states in which analytics has nothing to say yet. */
export function insightsMetricsOnly(lang: Lang, analysis: { state: "off"; settingsHref?: string } | { state: "waiting"; minutes: string }, showCost: boolean): Extract<BotInsightsView, { state: "ready" }> {
  const ready = insightsReady(lang, { flagged: "", unresolved: "", unanswered: "" }, showCost);
  return { ...ready, analysis };
}
