import { clientIdsForBilling } from "@/cores/clients";
import { safeErrorCode } from "@/platform/db";
import { record as recordEvent } from "@/platform/events";
import type { JobOptions } from "@/platform/jobs";

import { aiCostBreakdown } from "./internal/ai-costs";
import { closedClients, closeMonth } from "./internal/closes";
import { batches, loadCosts, loadPricing } from "./internal/load";
import { isBillable, periodCosts } from "./internal/month";
import { lastDayOfMonth, previousMonth } from "./internal/periods";
import { storedBreakdown } from "./internal/splits";
import { loadSettings } from "./settings";

export const closeMonthJob = {
  name: "billing.close-month",
  // Every day, not only on the 3rd: a month that could not be closed (no rate yet, a failure) is tried again the
  // next day, and a client already closed is left alone. No retries within the day.
  options: { cron: "0 6 * * *", policy: "stately", retryLimit: 0 },
} as const satisfies { name: string; options: JobOptions };

/** The first day of the month the job closes the previous one: reconciliation has then seen its last day twice. */
const FIRST_CLOSING_DAY = "03";

/**
 * Closes the previous month of every client billed in it that has some cost or fee and no close yet. A client that
 * fails does not stop the others; the failures are recorded as one `billing.close_failed` event per code, with how
 * many clients had it and nothing else. Handler of `closeMonthJob`, and what the CLI calls.
 */
export async function closePreviousMonth(): Promise<{ closed: number; failed: number }> {
  const today = new Date().toISOString().slice(0, 10);
  if (today.slice(8) < FIRST_CLOSING_DAY) return { closed: 0, failed: 0 };
  const month = previousMonth(today);
  const to = lastDayOfMonth(month);

  const failures = new Map<string, number>();
  const fail = (code: string, count = 1) => failures.set(code, (failures.get(code) ?? 0) + count);
  let closed = 0;

  // Only codes leave these catches: the message of a database error carries the query's parameters.
  try {
    const ids = await clientIdsForBilling({ month });
    const done = await closedClients(ids, month);
    for (const batch of batches(ids.filter((id) => !done.has(id)))) {
      try {
        const settings = await loadSettings();
        const [pricing, costs] = await Promise.all([loadPricing(batch, settings), loadCosts(batch, { from: month, to })]);
        for (const clientId of batch) {
          try {
            const period = periodCosts(costs.get(clientId)!, month, to);
            if (!isBillable(period, pricing(clientId).fee)) continue;
            // A day without a price would be frozen as costing nothing.
            if (period.unpriced) {
              fail("infra_unpriced");
              continue;
            }
            const usd = await aiCostBreakdown({ clientId, from: month, to });
            const outcome = await closeMonth({
              clientId,
              month,
              costs: { days: period.days, manual: period.manual },
              breakdown: (ai) => storedBreakdown(ai, usd),
              by: "job",
            });
            if (outcome.status === "closed") closed += 1;
            if (outcome.status === "no_rate") fail("no_rate");
          } catch (error) {
            fail(safeErrorCode(error));
          }
        }
      } catch (error) {
        fail(safeErrorCode(error), batch.length);
      }
    }
  } catch (error) {
    fail(safeErrorCode(error));
  }

  for (const [code, count] of failures) await recordEvent({ level: "warn", code: "billing.close_failed", data: { code, count } });
  return { closed, failed: [...failures.values()].reduce((total, count) => total + count, 0) };
}
