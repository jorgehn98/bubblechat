import type { ToolSummary } from "@/cores/tools";
import type { BotTimeSaved } from "@/crosscut/metrics";
import type { Locale, Messages } from "@/platform/i18n";
import type { TimeSavedBreakdown, TimeSavedRow } from "@/ui/templates/bot/BotInsights";

import { workTime } from "../../_time-saved";

/** What the admin's page read: the month's uses, and the bot's tools of today. */
export type TimeSavedRead = { month: BotTimeSaved; tools: readonly ToolSummary[] };

/**
 * The admin's table of where a bot's saved time comes from. `read` is null when it could not be read. It lists every
 * name that reported minutes in the month, even of a tool since renamed or deleted, and each current webhook tool with
 * uses, so that one that reports nothing shows; never the built-ins nor the MCP tools, which cannot report. Undefined
 * when nothing reported any: there is no table to show.
 */
export function timeSavedBreakdown(locale: Locale, m: Messages, read: TimeSavedRead | null, retryHref: string): TimeSavedBreakdown | undefined {
  const texts = m.bots.detail.timeSaved;
  if (read === null) return { state: "error", retryHref, texts };
  const webhooks = new Set(read.tools.flatMap((tool) => (tool.kind === "http" ? [tool.name] : [])));
  const { contacts } = read.month;
  const sources = [
    ...read.month.tools
      .filter((tool) => tool.reported > 0 || webhooks.has(tool.name))
      .map((tool) => ({ ...tool, key: `tool:${tool.name}`, code: true }))
      .toSorted((a, b) => b.minutes - a.minutes || b.uses - a.uses),
    ...(contacts.uses > 0 ? [{ ...contacts, key: "contacts", name: texts.contacts }] : []),
  ];
  if (!sources.some((source) => source.reported > 0)) return undefined;

  const number = new Intl.NumberFormat(locale);
  const sum = (of: "uses" | "reported" | "minutes") => sources.reduce((total, source) => total + source[of], 0);
  return {
    state: "ready",
    texts,
    rows: sources.map(({ minutes, uses, reported, ...source }): TimeSavedRow => ({
      ...source,
      uses: number.format(uses),
      reported: number.format(reported),
      saved: reported === 0 ? texts.notReported : workTime(locale, minutes),
    })),
    total: { uses: number.format(sum("uses")), reported: number.format(sum("reported")), saved: workTime(locale, sum("minutes")) },
  };
}
