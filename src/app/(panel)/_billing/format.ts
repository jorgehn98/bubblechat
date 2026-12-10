import type { Locale } from "@/platform/i18n";
import { formatMoney, type Currency } from "@/platform/money";

// Dates and figures of the money screens. Billing's months and days are UTC and travel as text ("YYYY-MM-DD",
// a month being its first day); nothing here adds or converts an amount.

export const utcDay = (now: Date = new Date()): string => now.toISOString().slice(0, 10);

/** The first day of the month of `day`: the form `billing` names a month in. */
export const monthStart = (day: string): string => `${day.slice(0, 7)}-01`;

const at = (day: string) => new Date(`${day}T00:00:00Z`);

export function addDays(day: string, count: number): string {
  const date = at(day);
  date.setUTCDate(date.getUTCDate() + count);
  return utcDay(date);
}

export function addMonths(month: string, count: number): string {
  const date = at(monthStart(month));
  date.setUTCMonth(date.getUTCMonth() + count);
  return utcDay(date);
}

export const daysInMonth = (month: string): number => Number(addDays(addMonths(month, 1), -1).slice(8));

export const dayOfMonth = (day: string): number => Number(day.slice(8));

const dateText = (locale: Locale, date: Date, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(date);

/** How many months back the pickers of the money and metrics screens go. */
const PAST_MONTHS = 12;

/**
 * The month of `?month=YYYY-MM`, one of the picker's (the current one and the 12 before it); anything else is the
 * current one. `month` is the form the cores name it in; `value` and `options` are the picker's.
 */
export function pickMonth(locale: Locale, value: string | undefined, today: string): { month: string; value: string; options: Array<{ value: string; label: string }> } {
  const current = monthStart(today);
  const months = Array.from({ length: PAST_MONTHS + 1 }, (_, i) => addMonths(current, -i));
  const month = months.find((candidate) => candidate.slice(0, 7) === value) ?? current;
  return {
    month,
    value: month.slice(0, 7),
    options: months.map((candidate) => ({ value: candidate.slice(0, 7), label: capitalize(locale, monthYear(locale, candidate)) })),
  };
}

/** "diciembre de 2026", "December 2026". */
export const monthYear = (locale: Locale, month: string): string => dateText(locale, at(month), { month: "long", year: "numeric" });

/** "diciembre", "December". */
export const monthName = (locale: Locale, month: string): string => dateText(locale, at(month), { month: "long" });

/** "31 de diciembre", "December 31". */
export const longDay = (locale: Locale, day: string): string => dateText(locale, at(day), { day: "numeric", month: "long" });

/** "7 dic", "Dec 7". */
export const shortDay = (locale: Locale, day: string): string => dateText(locale, at(day), { day: "numeric", month: "short" });

/** "3 dic 2026", "Dec 3, 2026", of a day or of an instant. */
export const mediumDate = (locale: Locale, value: string | Date): string =>
  dateText(locale, typeof value === "string" ? at(value) : value, { dateStyle: "medium" });

export const capitalize = (locale: Locale, text: string): string => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);

/** How long ago something happened, in the largest unit that reads well: "hace 12 min". */
export function ago(locale: Locale, when: Date, now: Date = new Date()): string {
  const relative = new Intl.RelativeTimeFormat(locale, { style: "short" });
  const minutes = Math.max(0, Math.floor((now.getTime() - when.getTime()) / 60_000));
  if (minutes < 60) return relative.format(-minutes, "minute");
  if (minutes < 48 * 60) return relative.format(-Math.floor(minutes / 60), "hour");
  return relative.format(-Math.floor(minutes / (24 * 60)), "day");
}

/** An amount as money, or null (the dash) when `billing` could not compute it. */
export const money = (locale: Locale, amount: string | null, currency: Currency): string | null =>
  amount === null ? null : formatMoney(amount, currency, locale);

/** A percentage kept as decimal text ("20.00"): "20 %" in Spanish, "20%" in English. */
export const percent = (locale: Locale, value: string): string =>
  new Intl.NumberFormat(locale, { style: "unit", unit: "percent", maximumFractionDigits: 2 }).format(value as `${number}`);

/** An ECB rate, USD per 1 EUR, with its four decimals. */
export const rate = (locale: Locale, usdPerEur: string): string =>
  new Intl.NumberFormat(locale, { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(usdPerEur as `${number}`);

/** A table's own entry, so a code such as "constructor" finds nothing. */
export const own = <T>(table: Record<string, T>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

/** A stored decimal ("5.50") as an input shows it in the language ("5,50" in Spanish); `decimalInput` reads it back. */
export const decimalValue = (locale: Locale, value: string): string => (locale === "es" ? value.replace(".", ",") : value);

/** What an admin typed in a decimal field, with a decimal comma read as a point; the core validates the rest. */
export function decimalInput(value: FormDataEntryValue | null): string {
  const text = String(value ?? "").trim();
  return /^-?\d+,\d+$/.test(text) ? text.replace(",", ".") : text;
}
