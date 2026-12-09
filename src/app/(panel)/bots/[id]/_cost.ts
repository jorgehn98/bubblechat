import type { ClientBreakdown } from "@/cores/billing";
import type { Locale, Messages } from "@/platform/i18n";
import type { BotKpi } from "@/ui/templates/bot/BotDetailTemplate";
import { fill } from "@/ui/templates/fill";

import { capitalize, money, monthName } from "../../_billing/format";

/**
 * The admin's one money figure of a bot: its AI of the month at OpenRouter's cost, without the commission, taken
 * from its client's split by bot. `data` is null when it could not be read.
 */
export function botMonthCost(
  locale: Locale,
  m: Messages,
  { botId, month, data }: { botId: string; month: string; data: ClientBreakdown | null },
): { title: string; kpis: BotKpi[] } {
  const t = m.bots.detail.monthCost;
  const part = data?.splits.byBot.find((candidate) => candidate.key === botId);
  // A bot with nothing in the split spent nothing, unless the month's AI could not be computed at all.
  const amount = data === null || data.amounts.ai === null ? null : part === undefined ? "0" : part.amount;
  const value = data === null ? null : money(locale, amount, data.currency);
  const delta = data === null ? t.error : data.missing === "no_rate" && value === null ? m.clients.billing.kpis.noRate : t.note;
  return {
    title: fill(t.title, { month: capitalize(locale, monthName(locale, month)) }),
    kpis: [{ label: t.label, value: value ?? "—", delta }],
  };
}
