import { round } from "./decimal";

export const CURRENCIES = ["EUR", "USD"] as const;

export type Currency = (typeof CURRENCIES)[number];

/**
 * An amount for people, in the currency and locale given: rounded to 2 decimals (half away from zero),
 * then formatted from the text itself, so a value beyond 2^53 keeps every digit.
 */
export function formatMoney(amount: string, currency: Currency, locale: string): string {
  const rounded = round(amount, 2);
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  // `round` has just validated and normalised the text; the type only admits template-literal numerics.
  return formatter.format(rounded as `${number}`);
}
