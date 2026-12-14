import type { ClientMetrics } from "@/crosscut/metrics";
import type { Locale, Messages } from "@/platform/i18n";
import type { MonthKpisProps } from "@/ui/templates/home/MonthKpis";
import { fill } from "@/ui/templates/fill";

import { capitalize, longDay, monthName } from "./_billing/format";
import { timeSavedKpi } from "./_time-saved";

/**
 * The client home's figures of the running month; `metrics` is null when they could not be read, and then the strip
 * only says so. The two analysis figures count by the date of the analysis, so they are never set against the
 * month's conversations (MET-D2), and without a single analysis they are a dash rather than a zero. The saved time is
 * only there when some was reported.
 */
export function homeKpis(locale: Locale, m: Messages, today: string, metrics: ClientMetrics | null): MonthKpisProps {
  const t = m.home.kpis;
  const title = capitalize(locale, fill(t.title, { month: monthName(locale, today) }));
  const meta = fill(m.metrics.soFar, { date: longDay(locale, today) });
  if (metrics === null) return { title, meta, items: [], error: { text: t.error, retry: t.retry, retryHref: "/" } };
  const number = new Intl.NumberFormat(locale);
  const { totals, insights } = metrics;
  const analysed = insights.analyzed > 0;
  const percent = insights.resolvedPercent;
  const timeSaved = timeSavedKpi(locale, m, metrics.timeSavedMinutes);
  return {
    title,
    meta,
    items: [
      { label: t.conversations, value: number.format(totals.conversations) },
      { label: t.contacts, value: number.format(totals.contacts) },
      {
        label: t.resolved,
        value: percent === null ? "—" : number.format(percent),
        unit: percent === null ? undefined : "%",
        delta: !analysed ? t.notAnalyzed : percent === null ? t.allUnclear : t.resolvedNote,
      },
      {
        label: t.unanswered,
        value: analysed ? number.format(insights.withUnanswered) : "—",
        delta: analysed ? t.unansweredNote : t.notAnalyzed,
      },
      ...(timeSaved ? [timeSaved] : []),
    ],
  };
}
