// Sample data of the client home template page. Fictional names only; amounts are the canonical ones of December
// 2026 (day 8 of 31, EUR), preformatted as the platform i18n would. The client sees only the total: never the breakdown.
import { timeSavedKpi } from "@/app/(panel)/_time-saved";
import { dictionary } from "@/platform/i18n";
import type { ClientHomeTemplateProps } from "@/ui/templates/home/ClientHomeTemplate";
import type { MonthKpiItem } from "@/ui/templates/home/MonthKpis";
import type { MonthUsageData } from "@/ui/templates/home/MonthUsageCard";

import type { Lang } from "../../_copy";
import { count, euro, sample } from "../../_sample";
import { appearances } from "../_sample-b";
import { summary } from "../bot/_sample";
import { copy } from "./_copy";
import type { HomeState } from "./_copy";

const BOT = "/dev/ui/templates/bot";
const RETRY = "/dev/ui/templates/home";

/** Ciclos Alameda's total so far, forecast and closed months; the same figures as the admin's table. */
export const usage = { total: 104.36, forecast: 108.41, previous: [112.48, 109.9, 106.15] } as const;

/** The client's KPIs are Faro's summary: the home and the bot's page must agree. */
const kpiValues = summary;

/**
 * Props of the home template for one state. `href` turns a gallery path into a link that keeps lang, theme and
 * accent (the tests pass the identity). The finding is not here: it carries the screen's primary button and the
 * page decides it.
 */
export function homeProps(lang: Lang, state: HomeState, href: (path: string) => string): ClientHomeTemplateProps {
  const c = copy[lang];
  const u = c.usageText;
  const loading = state === "loading";
  const empty = state === "empty";
  const failing = state === "error";
  const retry = href(RETRY);

  const timeSaved = empty ? undefined : timeSavedKpi(lang, dictionary(lang), kpiValues.timeSavedMinutes);
  const kpiItems: MonthKpiItem[] = [
    { label: c.kpis.labels[0], value: count(lang, empty ? 0 : kpiValues.conversations), delta: c.kpis.deltas[0] },
    { label: c.kpis.labels[1], value: count(lang, empty ? 0 : kpiValues.contacts), delta: empty ? undefined : c.kpis.deltas[1] },
    {
      label: c.kpis.labels[2],
      value: empty ? "—" : String(kpiValues.resolvedPct),
      unit: empty ? undefined : "%",
      delta: empty ? c.kpis.emptyResolved : c.kpis.deltas[2],
    },
    {
      label: c.kpis.labels[3],
      value: count(lang, empty ? 0 : kpiValues.unanswered),
      delta: empty ? undefined : c.kpis.deltas[3],
      deltaTone: empty ? "neutral" : "warn",
    },
    ...(timeSaved ? [timeSaved] : []),
  ];

  const data: MonthUsageData = {
    progress: { day: 8, days: 31, label: u.day, closes: u.closes },
    total: state === "no-rate" ? null : euro(lang, usage.total),
    forecast: state === "no-rate" ? null : euro(lang, usage.forecast),
    previous: usage.previous.map((total, i) => ({
      id: `2026-${11 - i}`,
      month: u.months[i]!,
      total: euro(lang, total),
      provisional: state === "provisional" && i === 0,
    })),
  };

  return {
    texts: c.texts,
    name: sample.client.name,
    coat: sample.client.coat,
    subtitle: empty ? c.emptySubtitle : c.subtitle,
    kpis: {
      title: c.kpis.title,
      meta: c.kpis.meta,
      items: kpiItems,
      loading,
      error: failing ? { text: c.kpis.error, retry: c.kpis.retry, retryHref: retry } : undefined,
    },
    bots: {
      rows:
        empty
          ? []
          : [
              {
                id: "faro",
                name: sample.bot,
                href: href(BOT),
                appearances: appearances.map((a) => ({ id: a.id, name: a.name, coat: a.coat })),
                conversations: count(lang, kpiValues.conversations),
              },
            ],
      loading,
      error: failing ? { text: c.botsError, retryHref: retry } : undefined,
    },
    usage: {
      texts: c.usage,
      usage: loading
        ? { status: "loading" }
        : empty
          ? { status: "empty", progress: data.progress, message: u.empty }
          : failing
            ? { status: "error", message: u.error, retryHref: retry, last: data }
            : { status: "ready", data },
    },
  };
}
