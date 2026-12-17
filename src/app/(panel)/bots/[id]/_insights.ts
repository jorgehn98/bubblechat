import { SENTIMENTS } from "@/cores/analytics";
import type { BotModelMetrics } from "@/cores/models";
import type { BotMetrics, Figures } from "@/crosscut/metrics";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import type { AppearanceMetric, BotInsightsProps, BotInsightsView, InsightRow, InsightsAnalysis } from "@/ui/templates/bot/BotInsights";
import { fill } from "@/ui/templates/fill";

import { capitalize, longDay, monthStart, monthYear, pickMonth } from "../../_billing/format";
import { timeSavedKpi } from "../../_time-saved";
import { ANALYTICS_SETTINGS_HREF } from "../../conversations/_analysis";
import { conversationsHref, type AnalysisTab } from "../../conversations/_view";
import { unansweredHref } from "../../unanswered/_view";
import { modelMetricsBreakdown } from "./_model-metrics";
import { timeSavedBreakdown, type TimeSavedRead } from "./_time-saved";

type Appearance = { id: string; name: string; accent: string };
type Status = { enabled: boolean; idleMinutes: number };

/** The mean from −1 to 1 in words. */
function sentimentWords(mean: number, words: Messages["bots"]["detail"]["insights"]["sentimentWords"]): string {
  if (mean >= 0.5) return words.positive;
  if (mean >= 0.15) return words.somewhatPositive;
  if (mean > -0.15) return words.neutral;
  if (mean > -0.5) return words.somewhatNegative;
  return words.negative;
}

/** The first and last UTC day of a month, the dates a conversations tab takes. */
function monthDays(month: string): { from: string; to: string } {
  const date = new Date(`${month}T00:00:00Z`);
  return { from: month, to: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).toISOString().slice(0, 10) };
}

const NOTHING: Figures = { conversations: 0, messages: 0, contacts: 0, inputTokens: 0, outputTokens: 0 };

const add = (a: Figures, b: Figures): Figures => ({
  conversations: a.conversations + b.conversations,
  messages: a.messages + b.messages,
  contacts: a.contacts + b.contacts,
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});

function appearanceRows(byAppearance: Record<string, Figures>, appearances: Appearance[], locale: Locale, names: { none: string; unknown: string }): AppearanceMetric[] {
  const number = new Intl.NumberFormat(locale);
  const row = (id: string, name: string, coat: string, figures: Figures = NOTHING): AppearanceMetric => ({
    id,
    name,
    coat,
    conversations: number.format(figures.conversations),
    messages: number.format(figures.messages),
    contacts: number.format(figures.contacts),
    tokens: number.format(figures.inputTokens + figures.outputTokens),
  });
  const rows = appearances.map((a) => row(a.id, a.name, a.accent, byAppearance[a.id]));
  // The groups of no listed appearance still count in the total, so the table shows them.
  const listed = new Set(appearances.map((a) => a.id));
  const unlisted = Object.entries(byAppearance).filter(([id]) => id !== "" && !listed.has(id));
  if (unlisted.length > 0) rows.push(row("unknown", names.unknown, "", unlisted.map(([, figures]) => figures).reduce(add)));
  // Calls with no appearance (embeddings, old rows) have only tokens: the rest are dashes.
  const none = byAppearance[""];
  if (none) rows.push({ ...row("none", names.none, "", none), conversations: null, messages: null, contacts: null });
  return rows;
}

/**
 * The month block of a bot's summary. `metrics` and `status` are null when they could not be read; `cost` is the
 * admin's alone and a client user's page passes none, and so is `timeSaved`, the tools by name. Nothing here divides a figure dated by the analysis by one
 * dated by the conversation (MET-D2).
 */
export function botInsightsBlock({
  locale,
  m,
  admin,
  botId,
  requestedMonth,
  today,
  appearances,
  metrics,
  status,
  cost,
  timeSaved,
  modelMetrics,
}: {
  locale: Locale;
  m: Messages;
  admin: boolean;
  botId: string;
  /** `?month=` as it came. */
  requestedMonth: string | undefined;
  today: string;
  appearances: Appearance[];
  metrics: BotMetrics | null;
  status: Status | null;
  cost?: { value: string; note: string };
  /** Null when it could not be read. */
  timeSaved?: TimeSavedRead | null;
  /** Admin only, null when it could not be read; absent for a client user. */
  modelMetrics?: BotModelMetrics | null;
}): BotInsightsProps {
  const t = m.bots.detail.insights;
  const { month, value, options } = pickMonth(locale, requestedMonth, today);
  const current = month === monthStart(today);
  const base = `/bots/${botId}`;
  const number = new Intl.NumberFormat(locale);
  const share = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const feedbackShare = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const shown = admin ? cost : undefined;

  // The tabs filter by the analysis date, so with the month's days they list what the block's figures count.
  const queue = (tab: AnalysisTab) => conversationsHref({ tab, bot: botId, ...monthDays(month) });

  const analysis = ({ insights }: BotMetrics): InsightsAnalysis => {
    if (insights.analyzed === 0) {
      if (status !== null && !status.enabled) return { state: "off", ...(admin && { settingsHref: ANALYTICS_SETTINGS_HREF }) };
      return { state: "waiting", minutes: number.format(status?.idleMinutes ?? 0) };
    }
    const row = (key: string, label: string, count: number): InsightRow => ({ key, label, count: number.format(count), share: share.format(count / insights.analyzed) });
    const words = m.conversations.analysis;
    const mean = insights.sentimentMean ?? 0;
    return {
      state: "ready",
      analyzed: plural(locale, t.analyzed, insights.analyzed),
      resolvedPct: insights.resolvedPercent === null ? null : number.format(insights.resolvedPercent),
      unclear: number.format(insights.unclear),
      unanswered: number.format(insights.withUnanswered),
      sentiment: {
        words: sentimentWords(mean, t.sentimentWords),
        figure: new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(mean),
        rows: SENTIMENTS.map((key) => row(key, words.sentiments[key], insights.sentiment[key])),
      },
      intents: insights.topIntents.map(({ intent, count }) => row(intent, words.intents[intent], count)),
      attention: {
        flagged: { count: number.format(insights.flagged), href: queue("flagged") },
        unresolved: { count: number.format(insights.unresolved), href: queue("unresolved") },
        // Its own page: the unresolved tab is a different set.
        unanswered: { count: number.format(insights.withUnanswered), href: unansweredHref(botId, value) },
      },
    };
  };

  const ready = (data: BotMetrics): BotInsightsView => {
    const { totals, byAppearance, insights, timeSavedMinutes, feedback } = data;
    if (insights.analyzed === 0 && timeSavedMinutes === 0 && Object.values(totals).every((figure) => figure === 0)) {
      return { state: "empty", action: { href: `${base}#appearances`, label: t.emptyAction } };
    }
    const rated = feedback.positive + feedback.negative;
    return {
      state: "ready",
      metrics: {
        conversations: number.format(totals.conversations),
        contacts: number.format(totals.contacts),
        timeSaved: timeSavedKpi(locale, m, timeSavedMinutes),
        ...(rated > 0 && {
          feedback: {
            title: t.block.feedback.title,
            label: t.block.feedback.label,
            value: feedbackShare.format(Math.min(feedback.positive / rated, feedback.negative > 0 ? 0.999 : 1)),
            delta: fill(t.block.feedback.note, { positive: number.format(feedback.positive), negative: number.format(feedback.negative) }),
          },
        }),
        appearances: appearanceRows(byAppearance, appearances, locale, { none: t.noAppearance, unknown: m.conversations.unknownAppearance }),
        total: {
          conversations: number.format(totals.conversations),
          messages: number.format(totals.messages),
          contacts: number.format(totals.contacts),
          tokens: number.format(totals.inputTokens + totals.outputTokens),
        },
      },
      analysis: analysis(data),
      ...(shown && { cost: shown.value }),
    };
  };

  const retryHref = `${base}?month=${value}`;
  return {
    title: capitalize(locale, monthYear(locale, month)),
    meta: current ? fill(m.metrics.soFar, { date: longDay(locale, today) }) : m.metrics.utcMonth,
    month: { value, options, action: base },
    // The cost is read apart from the figures: their failure does not take it away.
    view: metrics === null ? { state: "error", retryHref, ...(shown && { cost: shown.value }) } : ready(metrics),
    showCost: admin,
    ...(admin && timeSaved !== undefined && { timeSaved: timeSavedBreakdown(locale, m, timeSaved, retryHref) }),
    ...(admin && modelMetrics !== undefined && { modelMetrics: modelMetricsBreakdown(locale, m, modelMetrics, retryHref) }),
    texts: {
      ...t.block,
      // The link to the settings is the admin's: a client user's page does not get its words either.
      offSettings: admin ? t.block.offSettings : "",
      // A client user's page does not even get the words of the cost card.
      cost: shown ? { title: t.block.cost.title, label: m.bots.detail.monthCost.label, note: shown.note } : { title: "", label: "", note: "" },
      // An ended month gets no more figures either.
      empty: current ? t.block.empty : t.emptyEnded,
      // "Not analysed yet" is only true of the running month: an ended one gets no more analyses.
      waiting: current && status !== null ? t.block.waiting : t.noneInMonth,
    },
  };
}
