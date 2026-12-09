import { compare, DecimalError, div, isDecimal, mul, round, sub, sum, type Currency } from "@/platform/money";

import { convert, WORK_SCALE, type FxRate } from "./conversion";
import { isDay, monthOf } from "./periods";
import { LIMITS, withinLimits } from "./rules";

// The only place in the project that computes an amount of a client's month (BIL-D2, decision 0013):
//
//   ai         = sum over the days of convert(aiUsd of the day)
//   infra      = sum over the days of convert(infraUsd of the day) + the manual amount
//   commission = ai * feePct / 100
//   margin     = (infra + ai + commission) * marginPct / 100
//   total      = fee + infra + ai + commission + margin
//
// Margin can be negative (a discount, down to -100 %). Rounding each component on its own could then make the
// rounded margin larger in size than the rounded parts it discounts (0.004 + 0.004 of cost, -100 %: margin -0.01
// against 0.00 + 0.00), so after rounding the margin is clamped: infra + ai + commission + margin never goes below
// zero. And at exactly -100 % the margin is the rounded parts themselves, negated: that part is exactly 0 and the
// total is the fee, whatever the rounding of each component.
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
  /**
   * The last day of the period, UTC: the month's last day for a closed month or a forecast, today for the open
   * month so far. The days must lie in that month and not after it, and a manual amount in the other currency
   * converts with the rate of this day.
   */
  periodEnd: string;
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
  if (!isDay(input.periodEnd)) throw new DecimalError("periodEnd must be a calendar day");
  const month = monthOf(input.periodEnd);
  const seen = new Set<string>();
  for (const { day, aiUsd, infraUsd } of input.days) {
    if (!isDay(day) || seen.has(day)) throw new DecimalError("days must be calendar days, each once");
    if (monthOf(day) !== month || day > input.periodEnd) throw new DecimalError("a day lies outside the period");
    seen.add(day);
    if (!isDecimal(aiUsd) || !isDecimal(infraUsd) || aiUsd.startsWith("-") || infraUsd.startsWith("-")) {
      throw new DecimalError("a cost must be a decimal amount of zero or more");
    }
  }
  if (input.manual && (!isDecimal(input.manual.amount) || input.manual.amount.startsWith("-"))) {
    throw new DecimalError("the manual amount must be a decimal amount of zero or more");
  }
  // The ranges of the commands: what the settings accept is what the formula accepts.
  if (!withinLimits(input.fee, LIMITS.monthlyFee) || !withinLimits(input.feePct, LIMITS.feePct) || !withinLimits(input.marginPct, LIMITS.marginPct)) {
    throw new DecimalError("fee and percentages are outside the ranges of the settings");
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
    // The manual amount is for the whole month: when its currency differs it takes the rate of the last day of the period.
    const converted = convert(input.manual.amount, input.manual.currency, currency, rates, input.periodEnd);
    if (converted.kind === "no_rate") return noRate;
    infraParts.push(converted.amount);
    if (converted.rateDay) rateDays.push(converted.rateDay);
  }

  const ai = sum(aiParts);
  const infra = sum(infraParts);
  const commission = mul(ai, percent(input.feePct));
  const margin = mul(sum([infra, ai, commission]), percent(input.marginPct));

  const parts = { infra: round(infra, 2), ai: round(ai, 2), commission: round(commission, 2) };
  const discounted = sum([parts.infra, parts.ai, parts.commission]);
  const roundedMargin = round(margin, 2);
  const rounded = {
    fee,
    ...parts,
    // Never discount more than the rounded parts that are being discounted; a discount of 100 % discounts all of them.
    margin: compare(input.marginPct, "-100") === 0 || compare(sum([discounted, roundedMargin]), "0") < 0 ? round(sub("0", discounted), 2) : roundedMargin,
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
