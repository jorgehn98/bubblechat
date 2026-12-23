import type { BotSpendCap } from "@/cores/models";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import type { SpendCardProps } from "@/ui/templates/bot/SpendCard";
import { fill } from "@/ui/templates/fill";

/**
 * "25.0000" is typed back as "25": the core's numeric(12, 4) text without its trailing zeros. "12.3450" stays whole:
 * with three decimals it would read as a thousands separator, which the field refuses.
 */
const trimmed = (amount: string) => (amount.includes(".") && !/\.\d\d[1-9]0$/.test(amount) ? amount.replace(/\.?0+$/, "") : amount);

/**
 * What the spend card shows of a bot's cap. The amounts stay decimal text from the core (MDL-D4) and
 * are only formatted for the locale; the one number made here is the bar's fill, for display.
 */
export function spendView(locale: Locale, m: Messages, cap: BotSpendCap): Omit<SpendCardProps, "save" | "remove" | "texts"> {
  const s = m.bots.settings;
  const amounts = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const usd = (amount: string) => fill(s.usd, { amount: amounts.format(amount as `${number}`) });
  const ratio = cap.monthlyUsd === null ? null : Number(cap.spentMonthUsd) / Number(cap.monthlyUsd);
  return {
    state: cap.state,
    value: cap.monthlyUsd === null ? "" : trimmed(cap.monthlyUsd),
    figures: {
      month: usd(cap.spentMonthUsd),
      hour: usd(cap.spentHourUsd),
      cap: cap.monthlyUsd === null ? null : usd(cap.monthlyUsd),
      ceiling: cap.hourlyUsd === null ? null : usd(cap.hourlyUsd),
    },
    percent:
      ratio === null
        ? null
        : { value: Math.min(100, Math.round(ratio * 100)), text: new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(ratio) },
    pendingNote: cap.pendingCalls > 0 ? plural(locale, s.pending, cap.pendingCalls) : undefined,
  };
}
