import { DecimalError, div, isDecimal, mul, round, sum, type Currency } from "@/platform/money";

import { convert, WORK_SCALE, type FxRate } from "./conversion";
import { isDay } from "./periods";

// The only place in the project that computes an amount of a client's month (BIL-D2, decision 0013):
//
//   ai         = sum over the days of convert(aiUsd of the day)
//   infra      = sum over the days of convert(infraUsd of the day) + the manual amount
//   commission = ai * feePct / 100
//   margin     = (infra + ai + commission) * marginPct / 100
//   total      = fee + infra + ai + commission + margin
//
// Everything is exact decimal text and nothing is rounded until the end, when each component is rounded to
// 2 decimals (half away from zero) and the total is the sum of the ROUNDED components, so the figure the
// client sees and the admin's breakdown never differ by a cent.

/** What one day of the month cost, in USD, as the callers read it from `models` and `infra`. */
export interface DayCost {
  day: string;
  aiUsd: string;
  /** The AI cost of the day is OpenRouter's reconciled figure, not our estimate. */
  aiReconciled: boolean;
  infraUsd: string;
}

export interface FormulaInput {
  /** The currency of the instance: the one the amounts come out in. */
  currency: Currency;
  days: readonly DayCost[];
  /** A manual monthly infrastructure amount, whole in the month, in its own currency. */
  manual: { amount: string; currency: Currency } | null;
  /** The client's monthly fee in `currency`; counted whole from day 1. */
  fee: string;
  /** Percent, from -100 to 1000. */
  marginPct: string;
  /** OpenRouter's purchase commission, percent. */
  feePct: string;
  rates: readonly FxRate[];
}

/** Every amount is decimal text with exactly 2 decimals. */
export interface Amounts {
  fee: string;
  infra: string;
  ai: string;
  commission: string;
  margin: string;
  total: string;
}

export type FormulaResult =
  | ({
      kind: "ok";
      currency: Currency;
      reconciledDays: number;
      /** The latest ECB day whose rate went into the amounts; null when nothing needed converting. */
      fxLastDay: string | null;
    } & Amounts)
  | {
      /** A conversion had no rate on or before its day: callers show "no exchange rate" and the fee only. */
      kind: "no_rate";
      currency: Currency;
      fee: string;
      reconciledDays: number;
    };

const percent = (pct: string) => div(pct, "100", WORK_SCALE);

function check(input: FormulaInput): void {
  const seen = new Set<string>();
  for (const { day, aiUsd, infraUsd } of input.days) {
    if (!isDay(day) || seen.has(day)) throw new DecimalError("days must be calendar days, each once");
    seen.add(day);
    if (!isDecimal(aiUsd) || !isDecimal(infraUsd) || aiUsd.startsWith("-") || infraUsd.startsWith("-")) {
      throw new DecimalError("a cost must be a decimal amount of zero or more");
    }
  }
  if (input.manual && (!isDecimal(input.manual.amount) || input.manual.amount.startsWith("-"))) {
    throw new DecimalError("the manual amount must be a decimal amount of zero or more");
  }
  for (const value of [input.fee, input.marginPct, input.feePct]) {
    if (!isDecimal(value)) throw new DecimalError("fee and percentages must be decimal amounts");
  }
}

export function computeMonth(input: FormulaInput): FormulaResult {
  check(input);
  const { currency, rates } = input;
  const fee = round(input.fee, 2);
  const reconciledDays = input.days.filter((day) => day.aiReconciled).length;
  const noRate: FormulaResult = { kind: "no_rate", currency, fee, reconciledDays };

  const rateDays: string[] = [];
  const aiParts: string[] = [];
  const infraParts: string[] = [];
  for (const { day, aiUsd, infraUsd } of input.days) {
    for (const [usd, parts] of [
      [aiUsd, aiParts],
      [infraUsd, infraParts],
    ] as const) {
      const converted = convert(usd, "USD", currency, rates, day);
      if (converted.kind === "no_rate") return noRate;
      parts.push(converted.amount);
      if (converted.rateDay) rateDays.push(converted.rateDay);
    }
  }
  if (input.manual) {
    // The manual amount is for the whole month: when its currency differs it takes the rate of the last day
    // of the period (the latest known rate when the period has no days yet).
    const last = input.days.map((day) => day.day).toSorted().at(-1);
    const converted = convert(input.manual.amount, input.manual.currency, currency, rates, last);
    if (converted.kind === "no_rate") return noRate;
    infraParts.push(converted.amount);
    if (converted.rateDay) rateDays.push(converted.rateDay);
  }

  const ai = sum(aiParts);
  const infra = sum(infraParts);
  const commission = mul(ai, percent(input.feePct));
  const margin = mul(sum([infra, ai, commission]), percent(input.marginPct));

  const rounded = {
    fee,
    infra: round(infra, 2),
    ai: round(ai, 2),
    commission: round(commission, 2),
    margin: round(margin, 2),
  };
  return {
    kind: "ok",
    currency,
    ...rounded,
    total: round(sum([rounded.fee, rounded.infra, rounded.ai, rounded.commission, rounded.margin]), 2),
    reconciledDays,
    fxLastDay: rateDays.toSorted().at(-1) ?? null,
  };
}
