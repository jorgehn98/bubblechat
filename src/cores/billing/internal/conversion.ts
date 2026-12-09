import { div, DecimalError, isDecimal, mul, type Currency } from "@/platform/money";

import { isDay } from "./periods";

/** An ECB reference rate: USD per 1 EUR, published for one day. */
export interface FxRate {
  day: string;
  usdPerEur: string;
}

/** Division and product precision, in decimals: far finer than any cent, so rounding happens once, at the end. */
export const WORK_SCALE = 12;

/** A converted amount, unrounded, and the day of the rate it used (null when no rate was needed). */
export type Converted = { kind: "ok"; amount: string; rateDay: string | null } | { kind: "no_rate" };

/** A rate the ECB could have published: up to 4 decimals and above zero. */
export function assertRate(rate: FxRate): void {
  if (!isDay(rate.day) || !isDecimal(rate.usdPerEur, { maxDecimals: 4 }) || !/[1-9]/.test(rate.usdPerEur) || rate.usdPerEur.startsWith("-")) {
    throw new DecimalError("not a valid exchange rate");
  }
}

/**
 * The rate in force on `day`: the one published that day or, when the ECB did not publish (a weekend, a
 * holiday), the latest before it. Null when none exists on or before `day`: a rate is never invented.
 * Without a `day`, the latest known rate.
 */
export function rateOn(rates: readonly FxRate[], day?: string): FxRate | null {
  let found: FxRate | null = null;
  for (const rate of rates) {
    assertRate(rate);
    if ((day === undefined || rate.day <= day) && (found === null || rate.day > found.day)) found = rate;
  }
  return found;
}

const isZero = (amount: string) => !/[1-9]/.test(amount);

/**
 * An amount in `from` on `day`, in `to`: the same currency passes as is; USD becomes EUR by dividing by the rate
 * of the day and EUR becomes USD by multiplying by it (12 decimals). A zero amount needs no rate. Without a
 * rate on or before `day` the result is `no_rate`. The single conversion of the project: `toInstanceCurrency`
 * of the billing channels is this function.
 */
export function convert(amount: string, from: Currency, to: Currency, rates: readonly FxRate[], day?: string): Converted {
  if (!isDecimal(amount)) throw new DecimalError("not a decimal amount");
  if (from === to || isZero(amount)) return { kind: "ok", amount, rateDay: null };
  const rate = rateOn(rates, day);
  if (!rate) return { kind: "no_rate" };
  const converted = from === "USD" ? div(amount, rate.usdPerEur, WORK_SCALE) : mul(amount, rate.usdPerEur);
  return { kind: "ok", amount: converted, rateDay: rate.day };
}
