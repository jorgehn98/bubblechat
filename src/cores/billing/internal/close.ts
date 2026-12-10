import { round, type Currency } from "@/platform/money";

import { computeMonth, type FormulaInput } from "./formula";
import { daysInMonth, isMonth, lastDayOfMonth, monthOf } from "./periods";

/** What a closed month freezes: every rounded component, the total as their sum, and the terms it was computed with. */
export interface MonthSnapshot {
  currency: Currency;
  fee: string;
  infra: string;
  ai: string;
  commission: string;
  margin: string;
  total: string;
  /** The OpenRouter commission and the margin that applied, percent, 2 decimals. */
  feePct: string;
  marginPct: string;
  reconciledDays: number;
  daysInMonth: number;
  /** The latest ECB day whose rate was used; null when nothing needed converting. */
  fxLastDay: string | null;
}

/** A month with no rate for some conversion cannot be frozen: the close waits for the rate. */
export type BuiltClose = { kind: "ok"; snapshot: MonthSnapshot } | { kind: "no_rate" };

/**
 * The snapshot of `month` (the first day of a UTC month) from the inputs of its whole period: the same formula
 * as the live total, so a closed month shows what the open month showed. Pure.
 */
export function buildClose(month: string, inputs: Omit<FormulaInput, "periodEnd">): BuiltClose {
  if (!isMonth(month)) throw new RangeError("month must be the first day of a month");
  if (inputs.days.some(({ day }) => monthOf(day) !== month)) throw new RangeError("every day must belong to the month");
  const result = computeMonth({ ...inputs, periodEnd: lastDayOfMonth(month) });
  if (result.kind === "no_rate") return { kind: "no_rate" };
  return {
    kind: "ok",
    snapshot: {
      currency: result.currency,
      fee: result.fee,
      infra: result.infra,
      ai: result.ai,
      commission: result.commission,
      margin: result.margin,
      total: result.total,
      feePct: round(inputs.feePct, 2),
      marginPct: round(inputs.marginPct, 2),
      reconciledDays: result.reconciledDays,
      daysInMonth: daysInMonth(month),
      fxLastDay: result.fxLastDay,
    },
  };
}
