import { z } from "zod";

import { clientIdsForBilling, getClient, type Client } from "@/cores/clients";
import { connection, syncedThrough } from "@/cores/infra";
import { costBreakdown } from "@/cores/models";
import { safeErrorCode } from "@/platform/db";
import { assertAdmin, ConflictError, DomainError, InvalidInputError, NotFoundError, parseInput, uuidListSchema, type Scope } from "@/platform/domain";
import { add, compare, isDecimal, round, sum, type Currency } from "@/platform/money";

import { closedClients, latestCloses, recloseMonthWith, type MonthClose } from "./internal/closes";
import { convert, type FxRate } from "./internal/conversion";
import { lifetimeOf, loadCosts, loadLifetimes, loadPricing, loadRates, utcDay } from "./internal/load";
import { amountsOf, flagsOf, forecastOf, freezeBlocker, periodCosts, variableOf, type ClientCosts, type Lifetime, type PricingTerms, type Terms } from "./internal/month";
import { daysBetween, daysInMonth, forecastWindow, isDay, isMonth, lastDayOfMonth, monthOf, monthsBefore, previousMonth } from "./internal/periods";
import { splitsFromStored, splitsOf, storedBreakdown } from "./internal/splits";
import type { ClientMonthFlags, MissingReason, MonthAmounts, SplitPart, Splits } from "./internal/types";
import { existingClient, instanceBilling, loadSettings } from "./settings";

// The composed reads of `billing`: the formula of BIL-D2 fed with the costs of `models`
// (`dailyCostByClient`, `costBreakdown`) and `infra` (`dailyCost`), read inside the core. Every amount is decimal
// text with 2 decimals, in the currency the read names; a page formats it and never adds or converts anything.

export type { ClientMonthFlags, MissingReason, MonthAmounts, SplitPart, Splits };

// ---------------------------------------------------------------- client

/**
 * Why a client user has no figure: it never learns which part of the cost is missing. `no_history` is of the forecast
 * alone: no cost has a day to average yet.
 */
export type ClientMissingReason = "no_rate" | "no_history" | "unavailable";

/** A month the client sees in its list: a closed photo, or the month before while it is not closed yet. */
export interface ClientMonthTotal {
  /** The first day of the UTC month, `YYYY-MM-01`. */
  month: string;
  /** The currency of that month: a closed month keeps the one it was closed in. */
  currency: Currency;
  /** Null when it cannot be computed (`missing` says why). */
  total: string | null;
  /** The month before, computed live until the close job freezes it. */
  provisional: boolean;
  missing: ClientMissingReason | null;
}

/**
 * What a client user may know about money: the month's total so far and its forecast, and the previous months.
 * No fee, infrastructure, AI, commission or margin, ever (0013). Always an estimate.
 */
export interface ClientTotal {
  currency: Currency;
  taxes: "excluded" | "included";
  /** The current UTC month, `YYYY-MM-01`, and today, `YYYY-MM-DD`. */
  month: string;
  today: string;
  daysElapsed: number;
  daysInMonth: number;
  /** Null when it cannot be computed (`missing` says why). */
  toDate: string | null;
  forecast: string | null;
  missing: ClientMissingReason | null;
  /** Up to 12, newest first. */
  previous: ClientMonthTotal[];
  /** The latest day whose AI cost is OpenRouter's reconciled figure, or null. */
  freshness: { reconciledThrough: string | null };
}

// ---------------------------------------------------------------- admin

export interface ClosedInfo {
  revision: number;
  closedAt: Date;
  closedBy: "job" | "admin";
}

/** One client's month for the admin. */
export interface ClientMonth {
  clientId: string;
  /** open: the current month; provisional: an ended month not closed yet (computed live); closed: the latest photo. */
  status: "open" | "provisional" | "closed";
  /**
   * The client is billed that month (`clients.clientIdsForBilling`) or the month has a close. When false the figures
   * are what it would cost, charged to nobody.
   */
  billable: boolean;
  currency: Currency;
  amounts: MonthAmounts;
  /** End-of-month forecast, only for the open month; null otherwise or when it cannot be computed. */
  forecast: string | null;
  /** The variable part so far (total − fee), for the strip; null with the total. */
  variable: string | null;
  missing: MissingReason | null;
  /** The OpenRouter commission and the margin that apply (or applied, for a closed month), percent with 2 decimals. */
  feePct: string;
  marginPct: string;
  flags: ClientMonthFlags;
  /** Only for `closed`. */
  close: ClosedInfo | null;
}

export interface BillingFreshness {
  /** The latest reconciled day among the clients read, or null. */
  reconciledThrough: string | null;
  /** The last Railway sync; null when Railway is not connected. */
  railway: { at: Date | null; status: "ready" | "failed" | null; errorCode: string | null } | null;
  /** The latest ECB rate stored. */
  fx: { day: string; usdPerEur: string } | null;
}

/** The admin's month of several clients, with the sums the strip and the total row show. */
export interface Breakdown {
  month: string;
  currency: Currency;
  clients: ClientMonth[];
  /**
   * The sums of the clients' rounded components (each client in the instance currency; a closed month in another
   * currency is left out and counted in `excluded`). A component is null when any client's is for a `missing` reason;
   * an infrastructure without a source adds 0. Only billable clients count.
   */
  totals: MonthAmounts & { forecast: string | null; variable: string | null; cost: string | null };
  /** Clients left out of the totals because their closed month is in another currency. */
  excluded: number;
  /** Clients left out of the totals because they are not billed that month (`billable` false). */
  notBilled: number;
  freshness: BillingFreshness;
}

/** A month in the admin's list of the client's months. */
export interface MonthListEntry {
  month: string;
  currency: Currency;
  total: string | null;
  status: "provisional" | "closed";
  close: ClosedInfo | null;
  /** Why a provisional month has no total; null for a closed one. */
  missing: MissingReason | null;
}

export interface ClientBreakdown extends ClientMonth {
  month: string;
  /** The AI at cost split by bot, model and purpose; their parts add up to `amounts.ai`. */
  splits: Splits;
  /** Up to 12 ended months, newest first: closed ones and the month before while it is provisional. */
  months: MonthListEntry[];
  freshness: BillingFreshness;
}

// ---------------------------------------------------------------- composition

/** How many months before the current one can be read and are listed. */
const MONTHS_BACK = 12;

const utcToday = () => utcDay(new Date());

const monthSchema = z.string("invalid").refine(isMonth, "invalid");

function assertInWindow(month: string, current: string): void {
  if (month > current || month < (monthsBefore(current, MONTHS_BACK).at(-1) as string)) throw new InvalidInputError({ month: "out_of_window" });
}

/** The first day the open month needs: its own days and the 14 before today that the forecast averages. */
const openFrom = (today: string) => [monthOf(today), forecastWindow(today)[0] as string].toSorted()[0] as string;

const reconciledThrough = (costs: Iterable<ClientCosts>): string | null =>
  [...costs].flatMap((client) => client.ai.filter((day) => day.reconciled).map((day) => day.day)).toSorted().at(-1) ?? null;

const closedInfo = ({ revision, closedAt, closedBy }: MonthClose): ClosedInfo => ({ revision, closedAt, closedBy });

interface MonthContext {
  month: string;
  today: string;
  currency: Currency;
  feePct: string;
  rates: readonly FxRate[];
}

/** What else a client's month depends on: whether it is billed and, for the forecast of the open month, its lifetime. */
interface ClientFacts {
  billable: boolean;
  /** Only the open month needs it. */
  lifetime?: Lifetime;
}

/** For an id the scope cannot see: every day of the window counts. */
const UNKNOWN_LIFETIME: Lifetime = { createdDay: "", archived: false };

/** One client's month: the latest photo of a closed one, the formula on what was just read otherwise. */
function clientMonth(
  context: MonthContext,
  clientId: string,
  costs: ClientCosts,
  pricing: PricingTerms,
  close: MonthClose | undefined,
  { billable, lifetime = UNKNOWN_LIFETIME }: ClientFacts,
): ClientMonth {
  const { month, today, currency, feePct, rates } = context;
  const open = month === monthOf(today);
  const periodEnd = open ? today : lastDayOfMonth(month);
  const period = periodCosts(costs, month, periodEnd);
  if (close) {
    const { fee, infra, ai, commission, margin, total } = close;
    // The photo holds no flags and today's would not describe it. It does freeze a number with nothing to measure:
    // nothing frozen and no source today reads as unknown, not 0.
    const noInfraSource = period.noInfraSource && compare(infra, "0") === 0;
    const amounts = { fee, infra: noInfraSource ? null : infra, ai, commission, margin, total };
    return {
      clientId,
      status: "closed",
      billable,
      currency: close.currency,
      amounts,
      forecast: null,
      variable: variableOf(amounts),
      missing: null,
      feePct: close.feePct,
      marginPct: close.marginPct,
      flags: { estimatedDays: 0, instanceKey: false, noInfraSource, defaultFee: false, defaultMargin: false },
      close: closedInfo(close),
    };
  }
  const terms: Terms = { ...pricing, currency, feePct, rates };
  const { amounts, missing } = amountsOf(terms, period, periodEnd);
  const estimate = open ? forecastOf(terms, costs, period, today, lifetime) : { forecast: null, missing: null };
  return {
    clientId,
    status: open ? "open" : "provisional",
    billable,
    currency,
    amounts,
    forecast: estimate.forecast,
    variable: variableOf(amounts),
    missing: missing ?? estimate.missing,
    feePct: round(feePct, 2),
    marginPct: round(pricing.marginPct, 2),
    flags: flagsOf(period, pricing),
    close: null,
  };
}

const isBilled = async (clientId: string, month: string): Promise<boolean> => (await clientIdsForBilling({ month })).includes(clientId);

/** Whether the month before is still to be listed as provisional: billed in it and not closed. */
const isPending = async (clientId: string, month: string, closes: ReadonlyMap<string, MonthClose>): Promise<boolean> =>
  !closes.has(month) && (await isBilled(clientId, month));

/** The ended months of a client, newest first: every closed one and, while `pending`, the month before. */
function listedMonths(
  context: Omit<MonthContext, "month">,
  clientId: string,
  closes: ReadonlyMap<string, MonthClose>,
  pending: boolean,
  costs: ClientCosts,
  pricing: PricingTerms,
): MonthListEntry[] {
  const window = monthsBefore(monthOf(context.today), MONTHS_BACK);
  return window.flatMap((month, index): MonthListEntry[] => {
    const close = closes.get(month);
    if (close) return [{ month, currency: close.currency, total: close.total, status: "closed", close: closedInfo(close), missing: null }];
    if (index > 0 || !pending) return [];
    const live = clientMonth({ ...context, month }, clientId, costs, pricing, undefined, { billable: true });
    return [{ month, currency: live.currency, total: live.amounts.total, status: "provisional", close: null, missing: live.missing }];
  });
}

const closesByMonth = async (clientId: string, months: readonly string[]) =>
  new Map((await latestCloses([clientId], months)).map((close) => [close.month, close]));

/** The client, if the scope can see it: another client's id gets the answer of an id that does not exist. */
async function visibleClient(scope: Scope, clientId: string): Promise<Client> {
  const client = await getClient(scope, clientId);
  if (!client) throw new NotFoundError();
  return client;
}

const forClient = (reason: MissingReason | null): ClientMissingReason | null =>
  reason === null || reason === "no_rate" || reason === "no_history" ? reason : "unavailable";

/** The client's month: a client user reads only its own client; the admin may read any, to see what the client sees. */
export async function clientTotal(scope: Scope, input: { clientId: string }): Promise<ClientTotal> {
  const client = await visibleClient(scope, input.clientId);
  const clientId = client.id;
  const today = utcToday();
  const month = monthOf(today);
  const before = previousMonth(today);

  const closes = await closesByMonth(clientId, monthsBefore(month, MONTHS_BACK));
  const pending = await isPending(clientId, before, closes);
  const range = { from: pending ? before : openFrom(today), to: today };
  const settings = await loadSettings();
  const [pricingOf, allCosts, rates] = await Promise.all([
    loadPricing([clientId], settings),
    loadCosts([clientId], range),
    loadRates({ from: range.from, to: lastDayOfMonth(month) }),
  ]);
  const costs = allCosts.get(clientId)!;
  const pricing = pricingOf(clientId);
  const context = { today, currency: settings.currency, feePct: settings.openrouterFeePct, rates };
  const open = clientMonth({ ...context, month }, clientId, costs, pricing, undefined, { billable: true, lifetime: lifetimeOf(client) });

  // Built field by field: nothing of the breakdown may reach a client user.
  return {
    currency: settings.currency,
    taxes: settings.taxes,
    month,
    today,
    daysElapsed: daysBetween(month, today) + 1,
    daysInMonth: daysInMonth(month),
    toDate: open.amounts.total,
    forecast: open.forecast,
    missing: forClient(open.missing),
    previous: listedMonths(context, clientId, closes, pending, costs, pricing).map((entry) => ({
      month: entry.month,
      currency: entry.currency,
      total: entry.total,
      provisional: entry.status === "provisional",
      missing: forClient(entry.missing),
    })),
    freshness: { reconciledThrough: reconciledThrough([costs]) },
  };
}

async function billingFreshness(scope: Scope, costs: Iterable<ClientCosts>, fx: BillingFreshness["fx"]): Promise<BillingFreshness> {
  const railway = await connection(scope);
  return {
    reconciledThrough: reconciledThrough(costs),
    railway: railway.connected ? { at: railway.at, status: railway.status, errorCode: railway.errorCode } : null,
    fx,
  };
}

/** The sums of the clients in the instance currency; a component one of them cannot know is unknown for all. */
function totalsOf(clients: readonly ClientMonth[], currency: Currency, open: boolean): Pick<Breakdown, "totals" | "excluded" | "notBilled"> {
  const billed = clients.filter((client) => client.billable);
  const included = billed.filter((client) => client.currency === currency);
  const total = (of: (client: ClientMonth) => string | null): string | null => {
    const values = included.map(of);
    return values.every((value) => value !== null) ? round(sum(values), 2) : null;
  };
  // An infrastructure without a source is not known, and counts 0 as it does in the client's total.
  const infra = total((client) => client.amounts.infra ?? (client.flags.noInfraSource ? "0" : null));
  const ai = total((client) => client.amounts.ai);
  return {
    totals: {
      // Every client's fee is known, whatever else is missing.
      fee: total((client) => client.amounts.fee) as string,
      infra,
      ai,
      commission: total((client) => client.amounts.commission),
      margin: total((client) => client.amounts.margin),
      total: total((client) => client.amounts.total),
      // A client with no history yet has no forecast of its own, but its month so far is known: it counts that, as an
      // infrastructure without a source counts 0, so one new client does not hide the instance's forecast.
      forecast: open ? total((client) => client.forecast ?? (client.missing === "no_history" ? client.amounts.total : null)) : null,
      variable: total((client) => client.variable),
      cost: infra === null || ai === null ? null : round(add(infra, ai), 2),
    },
    excluded: billed.length - included.length,
    notBilled: clients.length - billed.length,
  };
}

const breakdownInput = z.strictObject({ month: monthSchema, clientIds: uuidListSchema(500).optional() });

/**
 * The month of the given clients or, without `clientIds`, of every client billed that month
 * (`clients.clientIdsForBilling`). Admin only. One read per source for the whole page, never one per client.
 */
export async function breakdown(scope: Scope, input: { month: string; clientIds?: string[] }): Promise<Breakdown> {
  assertAdmin(scope);
  const { month, clientIds } = parseInput(breakdownInput, input);
  const today = utcToday();
  const current = monthOf(today);
  assertInWindow(month, current);
  const open = month === current;
  const billedIds = await clientIdsForBilling({ month });
  const billed = new Set(billedIds);
  const ids = clientIds ?? billedIds;
  const range = { from: open ? openFrom(today) : month, to: open ? today : lastDayOfMonth(month) };

  const { lastFx, ...settings } = await instanceBilling(scope);
  const [pricingOf, costs, rates, closes, lifetimes] = await Promise.all([
    loadPricing(ids, settings),
    loadCosts(ids, range),
    loadRates({ from: range.from, to: lastDayOfMonth(month) }),
    open ? [] : latestCloses(ids, [month]),
    open ? loadLifetimes(scope, ids) : new Map<string, Lifetime>(),
  ]);
  const closeOf = new Map(closes.map((close) => [close.clientId, close]));
  const context = { month, today, currency: settings.currency, feePct: settings.openrouterFeePct, rates };
  const clients = ids.map((clientId) => {
    const close = closeOf.get(clientId);
    const facts = { billable: billed.has(clientId) || close !== undefined, lifetime: lifetimes.get(clientId) };
    return clientMonth(context, clientId, costs.get(clientId)!, pricingOf(clientId), close, facts);
  });
  return {
    month,
    currency: settings.currency,
    clients,
    ...totalsOf(clients, settings.currency, open),
    freshness: await billingFreshness(scope, costs.values(), lastFx),
  };
}

const clientMonthInput = z.strictObject({ clientId: z.string("invalid"), month: monthSchema });

/** One client's month with its splits and its months. Admin only. */
export async function clientBreakdown(scope: Scope, input: { clientId: string; month: string }): Promise<ClientBreakdown> {
  assertAdmin(scope);
  const parsed = parseInput(clientMonthInput, input);
  const client = await visibleClient(scope, parsed.clientId);
  const clientId = client.id;
  const { month } = parsed;
  const today = utcToday();
  const current = monthOf(today);
  assertInWindow(month, current);
  const open = month === current;
  const periodEnd = open ? today : lastDayOfMonth(month);
  const before = previousMonth(today);

  const window = monthsBefore(current, MONTHS_BACK);
  const closes = await closesByMonth(clientId, window);
  const pending = await isPending(clientId, before, closes);
  // The month asked for and, when it is still provisional, the month before for the list: one range when they touch.
  const ranges = open
    ? [{ from: pending ? before : openFrom(today), to: today }]
    : [{ from: month, to: periodEnd }, ...(pending && month !== before ? [{ from: before, to: lastDayOfMonth(before) }] : [])];

  const { lastFx, ...settings } = await instanceBilling(scope);
  const [pricingOf, allCosts, rates] = await Promise.all([
    loadPricing([clientId], settings),
    loadCosts([clientId], ...ranges),
    loadRates({ from: ranges[0]!.from, to: open ? lastDayOfMonth(month) : ranges.at(-1)!.to }),
  ]);
  const costs = allCosts.get(clientId)!;
  const pricing = pricingOf(clientId);
  const context = { today, currency: settings.currency, feePct: settings.openrouterFeePct, rates };
  const close = closes.get(month);
  const facts = { billable: close !== undefined || (await isBilled(clientId, month)), lifetime: lifetimeOf(client) };
  const figures = clientMonth({ ...context, month }, clientId, costs, pricing, close, facts);

  return {
    ...figures,
    month,
    splits: close
      ? splitsFromStored(close.breakdown)
      : splitsOf(figures.amounts.ai, await costBreakdown({ clientId, from: month, to: periodEnd })),
    months: listedMonths(context, clientId, closes, pending, costs, pricing),
    freshness: await billingFreshness(scope, [costs], lastFx),
  };
}

const conversionInput = z.strictObject({
  amountUsd: z.string("invalid").refine((value) => isDecimal(value) && !value.startsWith("-"), "invalid"),
  day: z.string("invalid").refine(isDay, "invalid"),
});

/** A USD amount of a day in the instance currency, with the day's rate (the last before it on a day without one). Admin only. */
export async function toInstanceCurrency(
  scope: Scope,
  input: { amountUsd: string; day: string },
): Promise<{ kind: "ok"; amount: string; currency: Currency } | { kind: "no_rate"; currency: Currency }> {
  assertAdmin(scope);
  const { amountUsd, day } = parseInput(conversionInput, input);
  const [{ currency }, rates] = await Promise.all([loadSettings(), loadRates({ from: day, to: day })]);
  const converted = convert(amountUsd, "USD", currency, rates, day);
  return converted.kind === "ok" ? { kind: "ok", amount: converted.amount, currency } : { kind: "no_rate", currency };
}

/** What a correction freezes of the month, read when it holds the month's lock; or why it cannot be frozen. */
async function measureMonth(clientId: string, month: string) {
  const to = lastDayOfMonth(month);
  // A month nobody is billed for gets no first close: it would charge it.
  if (!(await closedClients([clientId], month)).has(clientId) && !(await isBilled(clientId, month))) throw new ConflictError("not_billed");
  // Before the costs: read after them, a sync ending in between would vouch for what it did not hold.
  const through = await syncedThrough();
  const costs = (await loadCosts([clientId], { from: month, to })).get(clientId)!;
  const period = periodCosts(costs, month, to);
  const blocker = freezeBlocker(costs, period, through, to);
  if (blocker) throw new ConflictError(blocker);
  const usd = await costBreakdown({ clientId, from: month, to });
  return { costs: { days: period.days, manual: period.manual }, breakdown: (ai: string) => storedBreakdown(ai, usd) };
}

/** A failure that is not a refusal of the command, with its code and nothing else. */
class BillingStoreError extends Error {
  override readonly name = "BillingStoreError";
  constructor(readonly code: string) {
    super(code);
  }
}

/**
 * Closes again an ended month with the costs read now and the pricing and rates in force now: a new revision,
 * the earlier ones kept. Admin only, audited. ConflictError when the month cannot be frozen: `infra_stale` (its
 * Railway usage is not complete yet), `infra_uncovered` (it was not read from the month's first day), `infra_unpriced` (some of it has no price) or `not_billed` (never closed, of a
 * client not billed that month). Any other failure carries only its code: a database error holds the amounts.
 */
export async function recloseMonth(
  scope: Scope,
  input: { clientId: string; month: string },
): Promise<{ status: "closed"; revision: number } | { status: "no_rate" }> {
  assertAdmin(scope);
  const parsed = parseInput(clientMonthInput, input);
  try {
    const clientId = (await existingClient(parsed.clientId)).toLowerCase();
    const { month } = parsed;
    const current = monthOf(utcToday());
    assertInWindow(month, current);
    if (month === current) throw new InvalidInputError({ month: "not_ended" });
    const outcome = await recloseMonthWith(scope, { clientId, month }, () => measureMonth(clientId, month));
    return outcome.status === "closed" ? outcome : { status: "no_rate" };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new BillingStoreError(safeErrorCode(error));
  }
}
