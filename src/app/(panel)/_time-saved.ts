import type { Locale, Messages } from "@/platform/i18n";

/** Minutes of work as "45 min" or, from an hour up, "12 h 35 min" ("12 hr 35 min" in English). */
export function workTime(locale: Locale, minutes: number): string {
  // A narrow column breaks the text between the hours and the minutes, never between a number and its unit.
  const amount = (value: number, unit: "hour" | "minute") =>
    new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short" }).format(value).replaceAll(" ", "\u00a0");
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return amount(rest, "minute");
  return rest === 0 ? amount(hours, "hour") : `${amount(hours, "hour")} ${amount(rest, "minute")}`;
}

/** The month's saved time as a figure that says it is an estimate, for the client's home and a bot's summary; none without minutes. */
export function timeSavedKpi(locale: Locale, m: Messages, minutes: number): { label: string; value: string; delta: string } | undefined {
  const t = m.metrics.timeSaved;
  return minutes > 0 ? { label: t.label, value: workTime(locale, minutes), delta: t.estimate } : undefined;
}
