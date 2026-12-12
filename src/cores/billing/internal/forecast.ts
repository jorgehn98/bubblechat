import { div, sum } from "@/platform/money";

import { WORK_SCALE } from "./conversion";
import { computeMonth, type DayCost, type FormulaInput, type FormulaResult } from "./formula";
import { FORECAST_WINDOW_DAYS, isDay, lastDayOfMonth, monthOf, remainingDays } from "./periods";

// The end-of-month estimate (BIL-D6). It is the formula, not a second calculation: the days so far are real and
// every remaining day gets the average daily costs, one per component over its own history, so a future day converts
// with the latest known rate (a day after the last rate takes that one) and the fee and the manual amount stay whole.

/** One complete day of a component's history: what it cost, in USD. */
export interface HistoryDay {
  day: string;
  usd: string;
}

export interface ForecastInput extends Omit<FormulaInput, "days" | "periodEnd"> {
  /** Today, UTC. */
  today: string;
  /** The days of today's month so far, today included, that have cost; a day left out cost nothing. */
  toDate: readonly DayCost[];
  /**
   * The complete days to average each component over, apart because they can cover different days (BIL-D15): the
   * caller passes some of the 14 before today (`forecastWindow`, across months), zero-spend days included (at most 14,
   * each day once, all before today). A component with none adds nothing for the remaining days.
   */
  aiHistory: readonly HistoryDay[];
  infraHistory: readonly HistoryDay[];
}

function average(history: readonly HistoryDay[], today: string): string {
  const days = history.map((entry) => entry.day);
  if (days.length > FORECAST_WINDOW_DAYS || new Set(days).size !== days.length || days.some((day) => !isDay(day) || day >= today)) {
    throw new RangeError("a history must be at most 14 valid days, each once, all before today");
  }
  return days.length === 0 ? "0" : div(sum(history.map((entry) => entry.usd)), String(days.length), WORK_SCALE);
}

/**
 * An estimate, always: callers label it so. Same result as `computeMonth`, or `no_history` when neither component has
 * a day to average: the month so far is not a forecast.
 */
export function forecastMonth(input: ForecastInput): FormulaResult | { kind: "no_history" } {
  const { today, toDate, aiHistory, infraHistory, ...rest } = input;
  if (!isDay(today)) throw new RangeError("today must be a calendar day");
  if (toDate.some(({ day }) => !isDay(day) || monthOf(day) !== monthOf(today) || day > today)) {
    throw new RangeError("the days so far must be in today's month, today at most");
  }
  const aiUsd = average(aiHistory, today);
  const infraUsd = average(infraHistory, today);
  if (aiHistory.length === 0 && infraHistory.length === 0) return { kind: "no_history" };
  const future: DayCost[] = remainingDays(today).map((day) => ({ day, aiUsd, aiReconciled: false, infraUsd }));
  return computeMonth({ ...rest, periodEnd: lastDayOfMonth(today), days: [...toDate, ...future] });
}
