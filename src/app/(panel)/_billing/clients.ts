import type { Breakdown, ClientMonth } from "@/cores/billing";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import { add, div } from "@/platform/money";
import type { BillingNotice, ClientMark, ClientMoney, ClientsBilling } from "@/ui/templates/clients/ClientsBilling";
import { fill } from "@/ui/templates/fill";

import type { Activity } from "../_activity";
import { activityOf } from "../_activity";
import { ago, capitalize, dayOfMonth, daysInMonth, longDay, money, monthName, monthStart, monthYear, percent, rate, shortDay } from "./format";
import { railwayErrorText } from "./railway-errors";

export type ClientsMoneyInput = {
  locale: Locale;
  m: Messages;
  today: string;
  now: Date;
  /** The month's breakdown of every billed client, or null when it could not be read. */
  breakdown: Breakdown | null;
  /** The instance's OpenRouter commission, percent. */
  feePct: string;
  /** The month's conversations per client; null when they could not be counted. */
  conversations: Activity | null;
  /** Bots per client, of the clients listed and of the billed ones. */
  botCounts: Record<string, number>;
  /** The ids of the clients the table lists. */
  listed: readonly string[];
  /** The ids of the listed clients that are archived. */
  archived: readonly string[];
  /** Some client takes its infrastructure from Railway. */
  railwayInUse: boolean;
};

function marksOf(month: ClientMonth): ClientMark[] {
  const marks: ClientMark[] = [];
  // A mark about something missing is only for a figure the row shows as a dash.
  const { infra, total } = month.amounts;
  const dash = total === null || (month.status === "open" && month.forecast === null);
  if (month.flags.noInfraSource && infra === null) marks.push("no-source");
  if (month.missing === "no_rate" && dash) marks.push("no-rate");
  if (month.missing === "infra_uncovered" && (dash || infra === null)) marks.push("infra-uncovered");
  if (month.missing === "infra_unpriced" && (dash || infra === null)) marks.push("infra-unpriced");
  if (month.missing === "no_history" && dash) marks.push("no-history");
  if (month.flags.estimatedDays > 0) marks.push("unreconciled");
  if (month.flags.instanceKey) marks.push("instance-key");
  return marks;
}

/** The money view of the clients list: it formats what `billing.breakdown` gives and adds up no amount. */
export function clientsMoneyView(input: ClientsMoneyInput): {
  billing: ClientsBilling;
  moneyOf: (clientId: string) => ClientMoney;
  /** Right of the table's title. */
  meta: string;
  /** Null without a breakdown: the page keeps its own. */
  subtitle: string | null;
} {
  const { locale, m, today, now, breakdown, conversations, botCounts, listed } = input;
  const t = m.clients.billing;
  const month = breakdown?.month ?? monthStart(today);
  const currency = breakdown?.currency ?? "EUR";
  const number = new Intl.NumberFormat(locale);
  const byClient = new Map(breakdown?.clients.map((client) => [client.clientId, client]));
  const billed = breakdown?.clients.map((client) => client.clientId) ?? [];
  // Counts, not money: these the page may add up for the total row.
  const botsBilled = billed.reduce((sum, id) => sum + (botCounts[id] ?? 0), 0);
  const conversationsBilled = conversations === null || breakdown === null ? null : billed.reduce((sum, id) => sum + (activityOf(conversations, id) ?? 0), 0);
  const count = (value: number | null) => (value === null ? null : number.format(value));
  const archived = new Set(input.archived);

  const moneyOf = (clientId: string): ClientMoney => {
    const client = byClient.get(clientId);
    const amount = (value: string | null | undefined) => (client === undefined ? null : money(locale, value ?? null, client.currency));
    return {
      conversations: count(activityOf(conversations, clientId)),
      fee: amount(client?.amounts.fee),
      infra: amount(client?.amounts.infra),
      ai: amount(client?.amounts.ai),
      margin: client === undefined ? null : percent(locale, client.marginPct),
      today: amount(client?.amounts.total),
      forecast: amount(client?.forecast),
      // No read counts errors per client in one query.
      errors: null,
      marks: [...(archived.has(clientId) ? (["archived"] as const) : []), ...(client === undefined ? [] : marksOf(client))],
    };
  };

  const clients = breakdown?.clients ?? [];
  // The notice says the totals are not shown: only while a client's total is.
  const noRate = clients.some((client) => client.missing === "no_rate" && client.amounts.total === null);
  const totals = breakdown?.totals ?? null;
  const shown = (value: string | null | undefined) => money(locale, value ?? null, currency) ?? "—";
  const why = noRate ? t.kpis.noRate : t.kpis.incomplete;
  const monthTitle = capitalize(locale, monthName(locale, month));
  const day = dayOfMonth(today);
  const days = daysInMonth(month);

  const kpis: ClientsBilling["kpis"] = {
    title: fill(t.kpis.title, { month: monthTitle }),
    meta: fill(t.kpis.meta, { day: String(day) }),
    items: [
      {
        label: t.kpis.toDate,
        value: shown(totals?.total),
        delta:
          totals === null
            ? undefined
            : totals.total === null || totals.variable === null
              ? why
              : fill(t.kpis.toDateNote, { fee: shown(totals.fee), usage: shown(totals.variable) }),
      },
      {
        label: fill(t.kpis.forecast, { date: longDay(locale, `${month.slice(0, 8)}${days}`) }),
        value: shown(totals?.forecast),
        delta: totals === null ? undefined : totals.forecast === null ? why : t.kpis.forecastNote,
      },
      {
        label: t.kpis.cost,
        value: shown(totals?.cost),
        delta: totals === null ? undefined : totals.margin === null ? why : fill(t.kpis.marginNote, { margin: shown(totals.margin) }),
      },
      {
        label: t.kpis.conversations,
        value: count(conversationsBilled) ?? "—",
        delta: breakdown === null ? undefined : plural(locale, t.kpis.bots, botsBilled),
      },
    ],
  };

  const notices: BillingNotice[] = [];
  const railway = breakdown?.freshness.railway ?? null;
  if (breakdown === null) {
    notices.push({ tone: "danger", text: t.notices.error.text, action: { label: t.notices.error.action, href: "/clients" } });
  } else {
    if (railway === null && input.railwayInUse) {
      notices.push({ tone: "warn", text: t.notices.railwayOff.text, action: { label: t.notices.railwayOff.action, href: "/settings/railway" } });
    }
    if (railway?.status === "failed") {
      notices.push({
        tone: "warn",
        text: fill(t.notices.railwayFailed.text, { error: railwayErrorText(m, railway.errorCode ?? "") }),
        action: { label: t.notices.railwayFailed.action, href: "/settings/railway" },
      });
    }
    if (noRate) notices.push({ tone: "warn", text: t.notices.noRate.text, action: { label: t.notices.noRate.action, href: "/settings/billing" } });
    // Disconnected, the notice above already says it.
    if (railway !== null && clients.some((client) => marksOf(client).includes("infra-uncovered"))) {
      notices.push({ tone: "warn", text: t.notices.uncovered.text, action: { label: t.notices.uncovered.action, href: "/settings/railway" } });
    }
    if (clients.some((client) => marksOf(client).includes("infra-unpriced"))) {
      notices.push({ tone: "warn", text: t.notices.unpriced.text, action: { label: t.notices.unpriced.action, href: "/settings/railway" } });
    }
    // Today is never reconciled, so a single estimated day is the normal state and only the row's mark says it.
    // The instance key is never reconciled either.
    const pending = Math.max(0, ...clients.filter((client) => !client.flags.instanceKey).map((client) => client.flags.estimatedDays));
    if (pending > 1) notices.push({ tone: "info", text: fill(t.notices.unreconciled, { count: String(pending) }) });
  }

  const f = t.freshness;
  const freshness: string[] = [];
  if (breakdown !== null) {
    const { reconciledThrough, fx } = breakdown.freshness;
    freshness.push(reconciledThrough === null ? f.openrouterNone : fill(f.openrouter, { date: shortDay(locale, reconciledThrough) }));
    freshness.push(
      railway === null
        ? f.railwayOff
        : railway.at === null
          ? f.railwayNever
          : fill(railway.status === "failed" ? f.railwayFailed : f.railway, { when: ago(locale, railway.at, now) }),
    );
    freshness.push(fx === null ? f.ecbNone : fill(f.ecb, { date: shortDay(locale, fx.day), rate: rate(locale, fx.usdPerEur) }));
  }

  const billedClients = clients.filter((client) => client.billable);
  // With no source anywhere every row is a dash, and the sum of nothing known is not a cost of 0.
  const noSources = billedClients.length > 0 && billedClients.every((client) => client.flags.noInfraSource && client.amounts.infra === null);
  const listedIds = new Set(listed);
  const total: ClientsBilling["total"] =
    totals === null
      ? null
      : {
          // The sums are of every billed client: a filtered list says so instead of passing them as its own.
          label: billed.every((id) => listedIds.has(id)) ? undefined : fill(t.totalAll, { count: number.format(billed.length) }),
          bots: number.format(botsBilled),
          conversations: count(conversationsBilled) ?? "—",
          fee: money(locale, totals.fee, currency),
          infra: noSources ? null : money(locale, totals.infra, currency),
          ai: money(locale, totals.ai, currency),
          today: money(locale, totals.total, currency),
          forecast: money(locale, totals.forecast, currency),
          errors: null,
        };

  return {
    billing: {
      texts: t.texts,
      kpis,
      // 1 + commission: a factor for the formula's sentence, not an amount.
      commission: new Intl.NumberFormat(locale, { minimumFractionDigits: 3, maximumFractionDigits: 4 }).format(
        add("1", div(input.feePct, "100", 4)) as `${number}`,
      ),
      freshness,
      total,
      notices,
    },
    moneyOf,
    meta: fill(t.meta, { month: monthName(locale, month), currency }),
    subtitle:
      breakdown === null
        ? null
        : fill(t.subtitle, {
            clients: plural(locale, m.clients.count, billed.length),
            bots: plural(locale, t.botCount, botsBilled),
            month: monthYear(locale, month),
            day: String(day),
            days: String(days),
          }),
  };
}
