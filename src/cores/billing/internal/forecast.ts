import { div, sum } from "@/platform/money";

import { WORK_SCALE } from "./conversion";
import { computeMonth, type DayCost, type FormulaInput, type FormulaResult } from "./formula";
import { FORECAST_WINDOW_DAYS, isDay, lastDayOfMonth, monthOf, remainingDays } from "./periods";

// The end-of-month estimate (BIL-D6). It is the formula, not a second calculation: the days so far are real
// and every remaining day gets the average daily cost of the history, so a future day converts with the latest
// known rate (a day after the last rate takes that one) and the fee and the manual amount stay whole.

export interface ForecastInput extends Omit<FormulaInput, "days" | "periodEnd"> {
  /** Today, UTC. */
  today: string;
  /** The days of today's month so far, today included, that have cost; a day left out cost nothing. */
  toDate: readonly DayCost[];
  /**
   * The complete days to average over: the caller passes the 14 before today (`forecastWindow`, across months),
   * zero-spend days included, or fewer when it has fewer (at most 14, each day once, all before today). With none,
   * the remaining days cost nothing.
   */
  history: readonly Pick<DayCost, "day" | "aiUsd" | "infraUsd">[];
}

function average(values: readonly string[]): string {
  return values.length === 0 ? "0" : div(sum(values), String(values.length), WORK_SCALE);
}

/** An estimate, always: callers label it so. Same result as `computeMonth`. */
export function forecastMonth(input: ForecastInput): FormulaResult {
  const { today, toDate, history, ...rest } = input;
  if (!isDay(today)) throw new RangeError("today must be a calendar day");
  if (toDate.some(({ day }) => !isDay(day) || monthOf(day) !== monthOf(today) || day > today)) {
    throw new RangeError("the days so far must be in today's month, today at most");
  }
  const days = history.map((entry) => entry.day);
  if (days.length > FORECAST_WINDOW_DAYS || new Set(days).size !== days.length || days.some((day) => !isDay(day) || day >= today)) {
    throw new RangeError("the history must be at most 14 valid days, each once, all before today");
  }
  const aiUsd = average(history.map((day) => day.aiUsd));
  const infraUsd = average(history.map((day) => day.infraUsd));
  const future: DayCost[] = remainingDays(today).map((day) => ({ day, aiUsd, aiReconciled: false, infraUsd }));
  return computeMonth({ ...rest, periodEnd: lastDayOfMonth(today), days: [...toDate, ...future] });
}
