import { round } from "./decimal";

export const CURRENCIES = ["EUR", "USD"] as const;

export type Currency = (typeof CURRENCIES)[number];

/**
 * An amount for people, in the currency and locale given: rounded to 2 decimals (half away from zero),
 * then formatted from the text itself, so a value beyond 2^53 keeps every digit. `maxDecimals` (2 to 12)
 * keeps more of a very small amount, such as the cost of one conversation: trailing zeros past 2 are dropped.
 */
export function formatMoney(amount: string, currency: Currency, locale: string, { maxDecimals = 2 }: { maxDecimals?: number } = {}): string {
  const rounded = round(amount, maxDecimals);
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: maxDecimals,
  });
  // `round` has just validated and normalised the text; the type only admits template-literal numerics.
  return formatter.format(rounded as `${number}`);
}
