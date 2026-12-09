import type { Scope } from "@/platform/domain";
import type { Currency } from "@/platform/money";

// The composed reads of `billing` (T56, stage-04 §3.4): the formula of BIL-D2 fed with the costs of `models`
// (`dailyCostByClient`, `costBreakdown`) and `infra` (`dailyCost`), read inside the core. Every amount is decimal
// text with 2 decimals, in the currency the read names; a page formats it and never adds or converts anything.
//
// CONTRACT FIRST: the bodies below are placeholders until the core implementation lands in this same branch.

/** Why an amount could not be computed: never shown as 0, always as a dash with its reason. */
export type MissingReason =
  /** A USD cost has no ECB rate on or before its day (EUR instance before the first fetch). */
  | "no_rate"
  /** A Railway day used a measurement with no price in force. */
  | "infra_unpriced";

// ---------------------------------------------------------------- client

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
  missing: MissingReason | null;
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
  missing: MissingReason | null;
  /** Up to 12, newest first. */
  previous: ClientMonthTotal[];
  /** The latest day whose AI cost is OpenRouter's reconciled figure, or null. */
  freshness: { reconciledThrough: string | null };
}

/** The client's month: a client user reads only its own client; the admin may read any, to see what the client sees. */
export async function clientTotal(_scope: Scope, _input: { clientId: string }): Promise<ClientTotal> {
  throw new Error("billing.clientTotal: not implemented yet");
}

// ---------------------------------------------------------------- admin

export interface MonthAmounts {
  fee: string;
  /** Null when `missing` is set and the component depends on it. */
  infra: string | null;
  /** The AI at OpenRouter's cost, without the commission. */
  ai: string | null;
  commission: string | null;
  margin: string | null;
  total: string | null;
}

export interface ClientMonthFlags {
  /** Days of the month whose AI cost is still our estimate (not reconciled, or with calls still pending). */
  estimatedDays: number;
  /** Some call of the month used the instance key: never reconciled. */
  instanceKey: boolean;
  /** No infrastructure source (or Railway with nothing linked): the infra is unknown, not 0. */
  noInfraSource: boolean;
  /** The fee is the instance default, not the client's own. */
  defaultFee: boolean;
  /** The margin is the instance default. */
  defaultMargin: boolean;
}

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
   * currency is left out and counted in `excluded`). A component is null when any client's is.
   */
  totals: MonthAmounts & { forecast: string | null; variable: string | null; cost: string | null };
  /** Clients left out of the totals because their closed month is in another currency. */
  excluded: number;
  freshness: BillingFreshness;
}

/**
 * The month of the given clients or, without `clientIds`, of every client billed that month
 * (`clients.clientIdsForBilling`). Admin only. One read per source for the whole page, never one per client.
 */
export async function breakdown(_scope: Scope, _input: { month: string; clientIds?: string[] }): Promise<Breakdown> {
  throw new Error("billing.breakdown: not implemented yet");
}

/** One row of a split; `key` null is what could not be attributed. Amount in the month's currency, 2 decimals. */
export interface SplitPart {
  key: string | null;
  amount: string | null;
}

export interface Splits {
  byBot: SplitPart[];
  byModel: SplitPart[];
  /** `chat`, `analytics`, `embedding`. */
  byPurpose: SplitPart[];
}

/** A month in the admin's list of the client's months. */
export interface MonthListEntry {
  month: string;
  currency: Currency;
  total: string | null;
  status: "provisional" | "closed";
  close: ClosedInfo | null;
}

export interface ClientBreakdown extends ClientMonth {
  month: string;
  /** The AI at cost split by bot, model and purpose; their parts add up to `amounts.ai`. */
  splits: Splits;
  /** Up to 12 ended months, newest first: closed ones and the month before while it is provisional. */
  months: MonthListEntry[];
  freshness: BillingFreshness;
}

/** One client's month with its splits and its months. Admin only. */
export async function clientBreakdown(_scope: Scope, _input: { clientId: string; month: string }): Promise<ClientBreakdown> {
  throw new Error("billing.clientBreakdown: not implemented yet");
}

/** A USD amount of a day in the instance currency, with the day's rate (the last before it on a day without one). Admin only. */
export async function toInstanceCurrency(
  _scope: Scope,
  _input: { amountUsd: string; day: string },
): Promise<{ kind: "ok"; amount: string; currency: Currency } | { kind: "no_rate"; currency: Currency }> {
  throw new Error("billing.toInstanceCurrency: not implemented yet");
}

/**
 * Closes again an ended month with the costs read now and the pricing and rates in force now: a new revision,
 * the earlier ones kept. Admin only, audited.
 */
export async function recloseMonth(
  _scope: Scope,
  _input: { clientId: string; month: string },
): Promise<{ status: "closed"; revision: number } | { status: "no_rate" }> {
  throw new Error("billing.recloseMonth: not implemented yet");
}