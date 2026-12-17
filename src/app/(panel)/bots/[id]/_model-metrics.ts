import type { BotModelMetrics, ModelCallStats } from "@/cores/models";
import type { Locale, Messages } from "@/platform/i18n";
import type { ModelMetricsBreakdown, ModelMetricsRow, ModelMetricsTexts } from "@/ui/templates/bot/ModelMetrics";
import { fill } from "@/ui/templates/fill";

import { smallMoneyText } from "../../conversations/_view";

/** The admin's model metrics of a bot's month, formatted for the month block; `read` is null when it failed. */
export function modelMetricsBreakdown(locale: Locale, m: Messages, read: BotModelMetrics | null, retryHref: string): ModelMetricsBreakdown {
  const t = m.bots.detail.modelMetrics;
  const texts: ModelMetricsTexts = {
    title: t.title,
    meta: t.meta,
    model: t.model,
    calls: t.calls,
    errors: t.errors,
    meanLatency: t.meanLatency,
    maxLatency: t.maxLatency,
    firstToken: t.firstToken,
    tokensPerSecond: t.tokensPerSecond,
    costPerCall: t.costPerCall,
    total: t.total,
    missing: t.missing,
    empty: t.empty,
    error: t.error,
    retry: t.retry,
  };
  if (read === null) return { state: "error", retryHref, texts };

  const number = new Intl.NumberFormat(locale);
  const whole = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const oneDecimal = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const ms = (value: number | null): string | null => (value === null ? null : `${whole.format(Math.round(value))} ms`);
  const errorRate = (stats: ModelCallStats): string | null => {
    if (stats.calls === 0) return null;
    const text = percent.format(stats.failed / stats.calls);
    return stats.failed > 0 && !/[1-9]/.test(text) ? fill(t.errorBelow, { value: percent.format(0.001) }) : text;
  };
  const row = (key: string, model: string, stats: ModelCallStats): ModelMetricsRow => ({
    key,
    model,
    calls: number.format(stats.calls),
    errors: errorRate(stats),
    meanLatency: ms(stats.meanDurationMs),
    maxLatency: ms(stats.maxDurationMs),
    firstToken: ms(stats.meanFirstTokenMs),
    tokensPerSecond: stats.tokensPerSecond === null ? null : oneDecimal.format(stats.tokensPerSecond),
    costPerCall:
      stats.costPerCallUsd === null
        ? null
        : smallMoneyText(locale, stats.costPerCallUsd, "USD", stats.costComplete, { atLeast: t.costAtLeast, below: t.costBelow }),
  });
  return {
    state: "ready",
    texts,
    rows: read.byModel.map(({ model, ...stats }) => row(`model:${model}`, model, stats)),
    total: row("total", t.total, read.totals),
    note:
      read.totals.calls === 0
        ? ""
        : fill(t.note, {
            timed: number.format(read.totals.durationSamples),
            calls: number.format(read.totals.calls),
            firstToken: number.format(read.totals.firstTokenSamples),
          }),
  };
}
