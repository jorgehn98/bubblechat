// Days are UTC dates as `YYYY-MM-DD` strings: they compare as text, go to Postgres `date` columns as they are, and never
// pass through the local time zone.

const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

const at = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** A real calendar day: `2026-02-30` is not one. */
export const isDay = (value: string): boolean => DAY.test(value) && Number.isFinite(at(value)) && dayOf(new Date(at(value))) === value;

export const addDays = (day: string, days: number): string => dayOf(new Date(at(day) + days * DAY_MS));

export const daysBetween = (from: string, to: string): number => Math.round((at(to) - at(from)) / DAY_MS);

export const firstOfMonth = (day: string): string => `${day.slice(0, 7)}-01`;

export function firstOfPreviousMonth(day: string): string {
  const date = new Date(at(day));
  return dayOf(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1)));
}
