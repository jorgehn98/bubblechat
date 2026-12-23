import type { Locale } from "@/platform/i18n";

/**
 * A date with its time, for every panel screen that shows one: in UTC, as the day filters count, and saying so. The
 * zone is added by hand because Intl refuses `timeZoneName` next to `dateStyle` and `timeStyle`.
 */
export function dateTimeFormat(locale: Locale, dateStyle: "medium" | "long" = "medium"): { format: (date: Date) => string } {
  const format = new Intl.DateTimeFormat(locale, { dateStyle, timeStyle: "short", timeZone: "UTC" });
  return { format: (date) => `${format.format(date)} UTC` };
}
