// Calendar helpers for billing. Everything is UTC and works on text: a day is "YYYY-MM-DD", a month is its
// first day "YYYY-MM-01". Dates are never built from local time, and no number here is an amount.

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const at = (day: string) => new Date(`${day}T00:00:00Z`);
const textOf = (date: Date) => date.toISOString().slice(0, 10);

/** Whether `value` is a real calendar day written as "YYYY-MM-DD" (2026-02-30 is not, nor any of the year 0, which Postgres has not). */
export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY.test(value) || value.startsWith("0000")) return false;
  const date = at(value);
  return !Number.isNaN(date.getTime()) && textOf(date) === value;
}

/** Whether `value` is the first day of a month. */
export const isMonth = (value: unknown): value is string => isDay(value) && value.endsWith("-01");

function assertDay(day: string): void {
  if (!isDay(day)) throw new RangeError("not a calendar day");
}

/** The first day of the month that `day` belongs to. */
export function monthOf(day: string): string {
  assertDay(day);
  return `${day.slice(0, 7)}-01`;
}

export function addDays(day: string, count: number): string {
  assertDay(day);
  const date = at(day);
  date.setUTCDate(date.getUTCDate() + count);
  return textOf(date);
}

/** How many days from `from` to `to`, both calendar days; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  assertDay(from);
  assertDay(to);
  // Both are UTC midnights, so the difference is a whole number of days.
  return (at(to).getTime() - at(from).getTime()) / 86_400_000;
}

/** The first day of the month before the one `day` belongs to. */
export function previousMonth(day: string): string {
  const date = at(monthOf(day));
  date.setUTCMonth(date.getUTCMonth() - 1);
  return textOf(date);
}

/** The `count` months before the one `day` belongs to, newest first. */
export function monthsBefore(day: string, count: number): string[] {
  const months: string[] = [];
  for (let month = monthOf(day); months.length < count; ) months.push((month = previousMonth(month)));
  return months;
}

/** How many days the month of `day` has: 28 to 31. */
export function daysInMonth(day: string): number {
  const date = at(monthOf(day));
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return date.getUTCDate();
}

/** The last day of the month of `day`. */
export const lastDayOfMonth = (day: string): string => addDays(monthOf(day), daysInMonth(day) - 1);

/** Every day of the month of `day`, in order. */
export function daysOfMonth(day: string): string[] {
  const first = monthOf(day);
  return Array.from({ length: daysInMonth(day) }, (_, index) => addDays(first, index));
}

/** The `count` complete days before `day` (`day` itself is not complete), oldest first, across months. */
export function daysBefore(day: string, count: number): string[] {
  assertDay(day);
  return Array.from({ length: count }, (_, index) => addDays(day, index - count));
}

/** The window the forecast averages over: the 14 complete days before today. */
export const FORECAST_WINDOW_DAYS = 14;

export const forecastWindow = (today: string): string[] => daysBefore(today, FORECAST_WINDOW_DAYS);

/** Whether `day` is a Saturday or a Sunday, when the ECB does not publish. */
export const isWeekend = (day: string): boolean => {
  assertDay(day);
  return [0, 6].includes(at(day).getUTCDay());
};

/** The latest Monday-to-Friday day strictly before `day`: the day the ECB should have published by now. */
export function previousWeekday(day: string): string {
  let candidate = addDays(day, -1);
  while (isWeekend(candidate)) candidate = addDays(candidate, -1);
  return candidate;
}

/** The days of the month of `day` after `day`. */
export function remainingDays(day: string): string[] {
  const last = lastDayOfMonth(day);
  const after: string[] = [];
  for (let next = addDays(day, 1); next <= last; next = addDays(next, 1)) after.push(next);
  return after;
}
