import type { ClientBreakdown } from "@/cores/billing";
import type { Locale, Messages } from "@/platform/i18n";

import { money } from "../../_billing/format";

/**
 * The admin's one money figure of a bot: its AI of the month at OpenRouter's cost, without the commission, taken
 * from its client's split by bot, and the note under it. `data` is null when it could not be read.
 */
export function botMonthCost(locale: Locale, m: Messages, { botId, data }: { botId: string; data: ClientBreakdown | null }): { value: string; note: string } {
  const t = m.bots.detail.monthCost;
  const part = data?.splits.byBot.find((candidate) => candidate.key === botId);
  // A bot with nothing in the split spent nothing, unless the month's AI could not be computed at all.
  const amount = data === null || data.amounts.ai === null ? null : part === undefined ? "0" : part.amount;
  const value = data === null ? null : money(locale, amount, data.currency);
  const note = data === null ? t.error : data.missing === "no_rate" && value === null ? m.clients.billing.kpis.noRate : t.note;
  return { value: value ?? "—", note };
}
