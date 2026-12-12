import type { ClientBreakdown, ClientPricing, InstanceBilling, SplitPart } from "@/cores/billing";
import type { ClientSourceView, ConnectionView, ProjectView } from "@/cores/infra";
import type { Locale, Messages } from "@/platform/i18n";
import type { SpendSourceView } from "@/ui/templates/client/SpendSource";
import type { SpendSplit } from "@/ui/templates/client/SpendSplits";
import type { SpendTabProps } from "@/ui/templates/client/SpendTab";
import type { LinkOwner } from "@/ui/templates/client/spend";
import { fill } from "@/ui/templates/fill";

import {
  ago,
  dayOfMonth,
  daysInMonth,
  decimalValue,
  mediumDate,
  money,
  monthYear,
  pickMonth,
  own,
  percent,
  shortDay,
} from "../../_billing/format";

/** The spend tab's month, from `?month=YYYY-MM`. `month` is as `billing` names it. */
export function spendMonth(locale: Locale, value: string | undefined, today: string): { month: string; picker: Omit<SpendTabProps["month"], "action" | "hidden"> } {
  const { month, ...picker } = pickMonth(locale, value, today);
  return { month, picker: { ...picker, label: monthYear(locale, month) } };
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
  const { currency, amounts, freshness, close } = data;
  const amount = (value: string | null) => money(locale, value, currency);
  const split = (parts: SplitPart[], label: (key: string) => string): SpendSplit => {
    const rows = parts.flatMap((part) => (part.key === null ? [] : [{ id: part.key, label: label(part.key), amount: amount(part.amount) }]));
    const rest = parts.find((part) => part.key === null);
    // An unattributed part that could not be converted is still listed, with its dash.
    if (rest && rest.amount === null) rows.push({ id: "unattributed", label: t.splits.byBot.unattributed, amount: null });
    return { rows, unattributed: amount(rest?.amount ?? null), total: amount(amounts.ai) };
  };

  // A closed month is its photo: nothing of how the client stands today is said about it. A note about something
  // missing is only for the amount that is missing: `missing` may speak of the forecast alone.
  const closed = data.status === "closed";
  const flags = closed ? { estimatedDays: 0, instanceKey: false, noInfraSource: amounts.infra === null, defaultFee: false } : data.flags;

  return {
    status: "ready",
    view: {
      // The list only has the month before; an older one the job could not close is closed from here.
      // A month Railway never read cannot be closed with it, so the button is not offered.
      closeNow: data.status === "provisional" && data.billable && data.missing !== "infra_uncovered" ? data.month.slice(0, 7) : null,
      period: {
        status: data.status,
        label: monthYear(locale, data.month),
        progress: data.status === "open" ? fill(t.progress, { day: String(dayOfMonth(today)), days: String(daysInMonth(data.month)) }) : null,
        closedAt: close ? mediumDate(locale, close.closedAt) : null,
        revision: close?.revision ?? null,
        billable: data.billable,
      },
      // A month charged to nobody shows what it cost, and no fee, margin or total as if they were owed.
      lines: {
        fee: data.billable ? amount(amounts.fee) : null,
        infra: amount(amounts.infra),
        ai: amount(amounts.ai),
        commission: amount(amounts.commission),
        margin: data.billable ? amount(amounts.margin) : null,
      },
      total: data.billable ? amount(amounts.total) : null,
      // Nothing is forecast of a month that is charged to nobody.
      forecast: data.billable ? amount(data.forecast) : null,
      rates: { commission: percent(locale, data.feePct), margin: percent(locale, data.marginPct) },
      flags: {
        estimatedDays: flags.estimatedDays,
        instanceKey: flags.instanceKey,
        noInfraSource: flags.noInfraSource && amounts.infra === null,
        noFx: !closed && data.missing === "no_rate" && amounts.total === null,
        uncovered: !closed && data.missing === "infra_uncovered" && amounts.infra === null,
        unpriced: !closed && data.missing === "infra_unpriced" && amounts.infra === null,
        noHistory: data.status === "open" && data.missing === "no_history" && data.forecast === null,
        defaultFee: data.billable && flags.defaultFee,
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
      uncovered: entry.missing === "infra_uncovered",
    })),
  };
}

export function spendPricingView(locale: Locale, pricing: ClientPricing, instance: InstanceBilling, months: ClientBreakdown["months"]): SpendTabProps["pricing"] {
  // Only the month before is ever listed as provisional, and a new price reaches it until it closes (BIL-D5).
  const open = months.find((entry) => entry.status === "provisional");
  return {
    unclosed: open ? { month: monthYear(locale, open.month), uncovered: open.missing === "infra_uncovered" } : null,
    currency: instance.currency,
    fee: { value: decimalValue(locale, pricing.monthlyFee ?? ""), defaultLabel: money(locale, instance.defaultMonthlyFee, instance.currency) ?? "" },
    margin: { value: decimalValue(locale, pricing.marginPct ?? ""), defaultLabel: percent(locale, instance.defaultMarginPct) },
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
  const options = projects.map((project) => ({
    id: project.projectId,
    name: named(project.name, project.deleted),
    link: owners.get(`${project.projectId}:`) ?? null,
    services: project.services.map((service) => ({
      id: service.id,
      name: named(service.name, service.deleted),
      link: owners.get(`${project.projectId}:${service.id}`) ?? null,
    })),
  }));
  // What the client has linked and Railway no longer lists stays on the screen, ticked: saving must not drop it
  // without a word. Its id is all there is to name it by.
  for (const { projectId, serviceId } of mine?.links ?? []) {
    let option = options.find((candidate) => candidate.id === projectId);
    if (option === undefined) {
      option = { id: projectId, name: named(projectId, true), link: null, services: [] };
      options.push(option);
    }
    const link = owners.get(`${projectId}:${serviceId}`) ?? null;
    if (serviceId === "") option.link = link;
    else if (!option.services.some((service) => service.id === serviceId)) option.services.push({ id: serviceId, name: named(serviceId, true), link });
  }

  return {
    kind: mine?.kind === "manual" ? "manual" : linked ? "railway" : "none",
    railway: {
      status: !connection.connected ? "disconnected" : connection.status === "failed" ? "failed" : "connected",
      settingsHref: "/settings/railway",
      refreshedAt: refreshed === null ? null : ago(locale, refreshed, now),
      projects: options,
    },
    manual: { amount: decimalValue(locale, mine?.manualAmount ?? ""), currency: mine?.manualCurrency ?? currency },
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
