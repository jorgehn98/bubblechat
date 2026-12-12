// The parts of the contract of `composed.ts` that the internal modules build, apart so they do not import it back.

/** Why an amount could not be computed: never shown as 0, always as a dash with its reason. */
export type MissingReason =
  /** A USD cost has no ECB rate on or before its day (EUR instance before the first fetch). */
  | "no_rate"
  /** The Railway usage was not read from the start of the period: the sync began later, or has not run. */
  | "infra_uncovered"
  /** A Railway day used a measurement with no price in force. */
  | "infra_unpriced"
  /** Only the forecast: neither the AI nor the infrastructure has a day to average yet (a client created today). */
  | "no_history";

export interface MonthAmounts {
  fee: string;
  /** Null when `missing` is set and the component depends on it, or without an infrastructure source. */
  infra: string | null;
  /** The AI at OpenRouter's cost, without the commission. */
  ai: string | null;
  commission: string | null;
  margin: string | null;
  total: string | null;
}

/** Of a month computed live. A closed one has them all off, except `noInfraSource` when it froze no infrastructure and has no source. */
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