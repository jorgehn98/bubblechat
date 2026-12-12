import type { ClientTotal } from "@/cores/billing";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import type { ClientHomeBot, ClientHomeTemplateProps } from "@/ui/templates/home/ClientHomeTemplate";
import type { MonthUsageProps } from "@/ui/templates/home/MonthUsageCard";
import { fill } from "@/ui/templates/fill";

import { capitalize, dayOfMonth, daysInMonth, longDay, money, monthName, monthStart, monthYear } from "./format";

/**
 * The client's home. Everything about money comes from `ClientTotal`, which has no fee, infrastructure, AI or
 * margin, and only the fields named here reach the page. `total` is null when it could not be read.
 */
export function clientHomeView({
  locale,
  m,
  name,
  bots,
  total,
  today,
}: {
  locale: Locale;
  m: Messages;
  name: string;
  bots: ClientHomeBot[];
  total: ClientTotal | null;
  today: string;
}): ClientHomeTemplateProps {
  const h = m.home;
  const u = h.usage;
  const month = total?.month ?? monthStart(today);
  const day = total?.daysElapsed ?? dayOfMonth(today);
  const days = total?.daysInMonth ?? daysInMonth(month);
  const monthLabel = monthName(locale, month);

  const texts = {
    title: capitalize(locale, fill(u.title, { month: monthLabel })),
    estimate: u.estimate,
    total: u.total,
    forecast: u.forecast,
    previous: u.previous,
    provisional: u.provisional,
    note: total === null ? u.note : `${u.note} ${u.taxes[total.taxes]}`,
    // The reason is worded for the client: it never says which part of the cost is missing.
    noRate: total?.missing === "unavailable" ? u.incomplete : u.noRate,
    noHistory: u.noHistory,
    missing: u.missing,
    retry: u.retry,
  };
  const usage: MonthUsageProps["usage"] =
    total === null
      ? { status: "error", message: u.error, retryHref: "/" }
      : {
          status: "ready",
          data: {
            progress: {
              day,
              days,
              label: fill(u.day, { day: String(day), days: String(days) }),
              closes: fill(u.closes, { date: longDay(locale, `${month.slice(0, 8)}${days}`) }),
            },
            total: money(locale, total.toDate, total.currency),
            forecast: money(locale, total.forecast, total.currency),
            noHistory: total.missing === "no_history",
            previous: total.previous.map((previous) => ({
              id: previous.month,
              month: monthYear(locale, previous.month),
              total: money(locale, previous.total, previous.currency),
              provisional: previous.provisional,
            })),
          },
        };

  return {
    texts: { bots: { ...h.bots, meta: fill(h.bots.meta, { month: monthLabel }) } },
    name,
    // Clients have no coat of their own yet: the swatch stays neutral.
    coat: "",
    subtitle: fill(h.subtitle, {
      bots: bots.length === 0 ? h.noBots : plural(locale, h.botCount, bots.length),
      month: monthYear(locale, month),
      day: String(day),
      days: String(days),
    }),
    bots: { rows: bots },
    usage: { texts, usage },
  };
}
