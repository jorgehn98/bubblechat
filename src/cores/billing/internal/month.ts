import type { ClientInfraCost } from "@/cores/infra";
import type { DailyCost } from "@/cores/models";
import { compare, round, sub, type Currency } from "@/platform/money";

import type { FxRate } from "./conversion";
import { forecastMonth } from "./forecast";
import { computeMonth, type DayCost } from "./formula";
import { forecastWindow } from "./periods";
import type { ClientMonthFlags, MissingReason, MonthAmounts } from "./types";

// Turns what `models` and `infra` measured into the inputs of the formula and the forecast. Pure; no amount is
// computed here: the formula does (BIL-D2).

export interface ClientCosts {
  ai: readonly DailyCost[];
  infra: ClientInfraCost;
}

export interface PricingTerms {
  fee: string;
  marginPct: string;
  defaultFee: boolean;
  defaultMargin: boolean;
}

export interface Terms extends PricingTerms {
  currency: Currency;
  /** OpenRouter's commission, percent. */
  feePct: string;
  rates: readonly FxRate[];
}

/** What the forecast needs to know of a client. */
export interface Lifetime {
  /** The UTC day it was created. */
  createdDay: string;
  archived: boolean;
}

/** The costs of the days from `from` to `to`, in the shape of the formula. */
export interface PeriodCosts {
  days: DayCost[];
  manual: { amount: string; currency: Currency } | null;
  /** Some Railway day has no price: its cost is unknown, and `days` carries 0 for it. */
  unpriced: boolean;
  /** The Railway usage is not known from `from`: the sync started later, or never read. Not a cost of 0. */
  uncovered: boolean;
  noInfraSource: boolean;
  ai: DailyCost[];
}

const positive = (amount: string) => compare(amount, "0") > 0;

export function periodCosts({ ai, infra }: ClientCosts, from: string, to: string): PeriodCosts {
  const inside = ({ day }: { day: string }) => day >= from && day <= to;
  const aiDays = ai.filter(inside);
  const infraDays = infra.source === "railway" ? infra.days.filter(inside) : [];
  const aiOf = new Map(aiDays.map((entry) => [entry.day, entry]));
  const infraOf = new Map(infraDays.map((entry) => [entry.day, entry.usd]));
  return {
    days: [...new Set([...aiOf.keys(), ...infraOf.keys()])].toSorted().map((day) => ({
      day,
      aiUsd: aiOf.get(day)?.costUsd ?? "0",
      aiReconciled: aiOf.get(day)?.reconciled ?? false,
      infraUsd: infraOf.get(day) ?? "0",
    })),
    manual: infra.source === "manual" ? { amount: infra.amount, currency: infra.currency } : null,
    unpriced: infraDays.some((entry) => entry.usd === null),
    uncovered: infra.source === "railway" && (infra.coveredFrom === null || from < infra.coveredFrom),
    noInfraSource: infra.source === "none",
    ai: aiDays,
  };
}

/**
 * Why the month ending on `lastDay` cannot be frozen: its Railway usage has not been read again since it ended
 * (`syncedThrough` is the last day a sync stored), was never read from its first day, or some of it has no price.
 * Any of them would be frozen short.
 */
export function freezeBlocker(
  costs: ClientCosts,
  period: PeriodCosts,
  syncedThrough: string | null,
  lastDay: string,
): "infra_stale" | "infra_uncovered" | "infra_unpriced" | null {
  if (costs.infra.source === "railway" && (syncedThrough === null || syncedThrough <= lastDay)) return "infra_stale";
  if (period.uncovered) return "infra_uncovered";
  return period.unpriced ? "infra_unpriced" : null;
}

export function flagsOf(period: PeriodCosts, pricing: PricingTerms): ClientMonthFlags {
  return {
    estimatedDays: period.ai.filter((day) => day.pendingCalls > 0 || (!day.reconciled && positive(day.costUsd))).length,
    instanceKey: period.ai.some((day) => day.keyMode !== "client"),
    noInfraSource: period.noInfraSource,
    defaultFee: pricing.defaultFee,
    defaultMargin: pricing.defaultMargin,
  };
}

const formulaTerms = ({ currency, fee, marginPct, feePct, rates }: Terms) => ({ currency, fee, marginPct, feePct, rates });

/** The amounts of the period up to `periodEnd`: what cannot be known is null, never 0. */
export function amountsOf(terms: Terms, period: PeriodCosts, periodEnd: string): { amounts: MonthAmounts; missing: MissingReason | null } {
  const result = computeMonth({ ...formulaTerms(terms), periodEnd, days: period.days, manual: period.manual });
  if (result.kind === "no_rate") {
    return { amounts: { fee: result.fee, infra: null, ai: null, commission: null, margin: null, total: null }, missing: "no_rate" };
  }
  const { fee, infra, ai, commission, margin, total } = result;
  const unknownInfra = period.uncovered ? "infra_uncovered" : period.unpriced ? "infra_unpriced" : null;
  if (unknownInfra) return { amounts: { fee, infra: null, ai, commission, margin: null, total: null }, missing: unknownInfra };
  // Without a source the infrastructure counts 0 in the total and shows as unknown.
  return { amounts: { fee, infra: period.noInfraSource ? null : infra, ai, commission, margin, total }, missing: null };
}

export const variableOf = ({ total, fee }: MonthAmounts): string | null => (total === null ? null : round(sub(total, fee), 2));

/**
 * The end-of-month estimate on `today`: `toDate` is the month so far, and each component's history is some of the 14
 * complete days before today, those without cost included (BIL-D15). The AI's starts the day the client was created.
 * Railway's also takes the earlier days it read: the project's usage is known from before the client existed. An
 * archived client spends no more AI, so its days count 0; its infrastructure may still be running and goes on.
 */
export function forecastOf(
  terms: Terms,
  costs: ClientCosts,
  toDate: PeriodCosts,
  today: string,
  { createdDay, archived }: Lifetime,
): { forecast: string | null; missing: MissingReason | null } {
  const { infra } = costs;
  const window = forecastWindow(today);
  const aiDays = window.filter((day) => day >= createdDay);
  // A post-creation day before `coveredFrom` stays in, so it still reads as uncovered.
  const infraDays =
    infra.source === "railway" ? window.filter((day) => day >= createdDay || (infra.coveredFrom !== null && day >= infra.coveredFrom)) : [];
  // Both end yesterday and Railway's holds the AI's, so the longer one spans both.
  const span = infraDays.length > aiDays.length ? infraDays : aiDays;
  const past = periodCosts(costs, span[0] ?? today, span.at(-1) ?? today);
  if (toDate.uncovered || (span.length > 0 && past.uncovered)) return { forecast: null, missing: "infra_uncovered" };
  if (toDate.unpriced || (span.length > 0 && past.unpriced)) return { forecast: null, missing: "infra_unpriced" };
  const costOf = new Map(past.days.map((day) => [day.day, day]));
  const result = forecastMonth({
    ...formulaTerms(terms),
    today,
    toDate: toDate.days,
    aiHistory: aiDays.map((day) => ({ day, usd: archived ? "0" : (costOf.get(day)?.aiUsd ?? "0") })),
    infraHistory: infraDays.map((day) => ({ day, usd: costOf.get(day)?.infraUsd ?? "0" })),
    manual: toDate.manual,
  });
  return result.kind === "ok" ? { forecast: result.total, missing: null } : { forecast: null, missing: result.kind };
}
