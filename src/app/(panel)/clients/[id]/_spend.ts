import type { ClientBreakdown, ClientPricing, InstanceBilling, SplitPart } from "@/cores/billing";
import type { ClientSourceView, ConnectionView, ProjectView } from "@/cores/infra";
import type { Locale, Messages } from "@/platform/i18n";
import type { SpendSourceView } from "@/ui/templates/client/SpendSource";
import type { SpendSplit } from "@/ui/templates/client/SpendSplits";
import type { SpendTabProps } from "@/ui/templates/client/SpendTab";
import type { LinkOwner } from "@/ui/templates/client/spend";
import { fill } from "@/ui/templates/fill";

import {
  addMonths,
  ago,
  capitalize,
  dayOfMonth,
  daysInMonth,
  mediumDate,
  money,
  monthStart,
  monthYear,
  own,
  percent,
  shortDay,
} from "../../_billing/format";

/** The current month and the 12 before it. */
const PAST_MONTHS = 12;

/**
 * The month of `?month=YYYY-MM`, one of the picker's; anything else is the current one. `month` is as `billing`
 * names it ("YYYY-MM-01").
 */
export function spendMonth(locale: Locale, value: string | undefined, today: string): { month: string; picker: Omit<SpendTabProps["month"], "action" | "hidden"> } {
  const current = monthStart(today);
  const months = Array.from({ length: PAST_MONTHS + 1 }, (_, i) => addMonths(current, -i));
  const month = months.find((candidate) => candidate.slice(0, 7) === value) ?? current;
  const label = (candidate: string) => capitalize(locale, monthYear(locale, candidate));
  return {
    month,
    picker: {
      value: month.slice(0, 7),
      label: monthYear(locale, month),
      options: months.map((candidate) => ({ value: candidate.slice(0, 7), label: label(candidate) })),
    },
  };
}

/** The month's breakdown, splits and ended months as the tab shows them: formatted, never added up. */
export function spendBlock({
  locale,
  m,
  data,
  botNames,
  today,
  now,
}: {
  locale: Locale;
  m: Messages;
  data: ClientBreakdown;
  botNames: ReadonlyMap<string, string>;
  today: string;
  now: Date;
}): Extract<SpendTabProps["block"], { status: "ready" }> {
  const t = m.spend;
  const { currency, amounts, flags, freshness, close } = data;
  const amount = (value: string | null) => money(locale, value, currency);
  const split = (parts: SplitPart[], label: (key: string) => string): SpendSplit => {
    const rows = parts.flatMap((part) => (part.key === null ? [] : [{ id: part.key, label: label(part.key), amount: amount(part.amount) }]));
    const rest = parts.find((part) => part.key === null);
    // An unattributed part that could not be converted is still listed, with its dash.
    if (rest && rest.amount === null) rows.push({ id: "unattributed", label: t.splits.byBot.unattributed, amount: null });
    return { rows, unattributed: amount(rest?.amount ?? null), total: amount(amounts.ai) };
  };

  return {
    status: "ready",
    view: {
      period: {
        status: data.status,
        label: monthYear(locale, data.month),
        progress: data.status === "open" ? fill(t.progress, { day: String(dayOfMonth(today)), days: String(daysInMonth(data.month)) }) : null,
        closedAt: close ? mediumDate(locale, close.closedAt) : null,
        revision: close?.revision ?? null,
      },
      lines: {
        fee: amount(amounts.fee),
        // Without a source the infrastructure is unknown, not 0.
        infra: flags.noInfraSource ? null : amount(amounts.infra),
        ai: amount(amounts.ai),
        commission: amount(amounts.commission),
        margin: amount(amounts.margin),
      },
      total: amount(amounts.total),
      forecast: amount(data.forecast),
      rates: { commission: percent(locale, data.feePct), margin: percent(locale, data.marginPct) },
      flags: {
        estimatedDays: flags.estimatedDays,
        instanceKey: flags.instanceKey,
        noInfraSource: flags.noInfraSource,
        noFx: data.missing === "no_rate",
        unpriced: data.missing === "infra_unpriced",
        defaultFee: flags.defaultFee,
      },
      freshness: {
        openrouter: freshness.reconciledThrough === null ? null : shortDay(locale, freshness.reconciledThrough),
        railway: freshness.railway?.at ? ago(locale, freshness.railway.at, now) : null,
        fx: freshness.fx === null ? null : shortDay(locale, freshness.fx.day),
      },
    },
    splits: {
      byBot: split(data.splits.byBot, (id) => botNames.get(id) ?? t.deletedBot),
      byModel: split(data.splits.byModel, (model) => model),
      byPurpose: split(data.splits.byPurpose, (purpose) => own<string>(t.purposes, purpose) ?? purpose),
    },
    closes: data.months.map((entry) => ({
      id: entry.month.slice(0, 7),
      label: monthYear(locale, entry.month),
      total: money(locale, entry.total, entry.currency),
      status: entry.status,
      closedAt: entry.close ? mediumDate(locale, entry.close.closedAt) : null,
      revision: entry.close?.revision ?? null,
    })),
  };
}

export function spendPricingView(locale: Locale, pricing: ClientPricing, instance: InstanceBilling): SpendTabProps["pricing"] {
  return {
    currency: instance.currency,
    fee: { value: pricing.monthlyFee ?? "", defaultLabel: money(locale, instance.defaultMonthlyFee, instance.currency) ?? "" },
    margin: { value: pricing.marginPct ?? "", defaultLabel: percent(locale, instance.defaultMarginPct) },
  };
}

/**
 * The client's infrastructure source and what it may be linked to. A Railway source with nothing linked is "none",
 * which is what `billing` makes of it.
 */
export function spendSourceView({
  locale,
  m,
  client,
  sources,
  projects,
  connection,
  clientNames,
  currency,
  now,
}: {
  locale: Locale;
  m: Messages;
  client: { id: string; name: string };
  sources: ClientSourceView[];
  projects: ProjectView[];
  connection: ConnectionView;
  clientNames: ReadonlyMap<string, string>;
  currency: "EUR" | "USD";
  now: Date;
}): SpendSourceView {
  const mine = sources.find((source) => source.clientId === client.id);
  const owners = new Map<string, LinkOwner>();
  for (const source of sources) {
    for (const link of source.links) {
      const isOwn = source.clientId === client.id;
      owners.set(`${link.projectId}:${link.serviceId}`, { own: isOwn, clientName: isOwn ? client.name : (clientNames.get(source.clientId) ?? "") });
    }
  }
  const named = (name: string, deleted: boolean) => (deleted ? fill(m.spend.source.deleted, { name }) : name);
  const refreshed = projects.reduce<Date | null>((latest, project) => (latest === null || project.refreshedAt > latest ? project.refreshedAt : latest), null);
  const linked = (mine?.links.length ?? 0) > 0;

  return {
    kind: mine?.kind === "manual" ? "manual" : linked ? "railway" : "none",
    railway: {
      status: !connection.connected ? "disconnected" : connection.status === "failed" ? "failed" : "connected",
      settingsHref: "/settings/railway",
      refreshedAt: refreshed === null ? null : ago(locale, refreshed, now),
      projects: projects.map((project) => ({
        id: project.projectId,
        name: named(project.name, project.deleted),
        link: owners.get(`${project.projectId}:`) ?? null,
        services: project.services.map((service) => ({
          id: service.id,
          name: named(service.name, service.deleted),
          link: owners.get(`${project.projectId}:${service.id}`) ?? null,
        })),
      })),
    },
    manual: { amount: mine?.manualAmount ?? "", currency: mine?.manualCurrency ?? currency },
    confirmUnlink: linked,
  };
}

/** What the Railway boxes send: `project:<id>` or `service:<projectId>:<serviceId>`. Anything else is dropped. */
export function linksFrom(values: readonly FormDataEntryValue[]): Array<{ projectId: string; serviceId?: string }> {
  return values.flatMap((value) => {
    const [kind, projectId, serviceId] = String(value).split(":");
    if (kind === "project" && projectId) return [{ projectId }];
    return kind === "service" && projectId && serviceId ? [{ projectId, serviceId }] : [];
  });
}
