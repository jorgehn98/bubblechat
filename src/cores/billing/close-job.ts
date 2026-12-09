import { clientIdsForBilling } from "@/cores/clients";
import { syncedThrough } from "@/cores/infra";
import { safeErrorCode } from "@/platform/db";
import { record as recordEvent } from "@/platform/events";
import type { JobOptions } from "@/platform/jobs";

import { aiCostBreakdown } from "./internal/ai-costs";
import { closedClients, closeMonth } from "./internal/closes";
import { batches, loadCosts } from "./internal/load";
import { freezeBlocker, periodCosts } from "./internal/month";
import { lastDayOfMonth, previousMonth } from "./internal/periods";
import { storedBreakdown } from "./internal/splits";

export const closeMonthJob = {
  name: "billing.close-month",
  // Every day, not only on the 3rd: a month that could not be closed (no rate yet, a failure) is tried again the
  // next day, and a client already closed is left alone. No retries within the day.
  options: { cron: "0 6 * * *", policy: "stately", retryLimit: 0 },
} as const satisfies { name: string; options: JobOptions };

/** The first day of the month the job closes the previous one: reconciliation has then seen its last day twice. */
const FIRST_CLOSING_DAY = "03";

/**
 * Closes the previous month of every client billed in it that has no close yet, those with nothing to charge too: a
 * month left open would take whatever price is set later. A client that cannot be closed does not stop the others
 * and is tried again the next day; each is a `billing.close_failed` event with its code and nothing else, and a run
 * that cannot read what it needs is one `billing.close_run_failed`. Handler of `closeMonthJob`, and what the CLI calls.
 */
export async function closePreviousMonth(): Promise<{ closed: number; failed: number }> {
  const today = new Date().toISOString().slice(0, 10);
  if (today.slice(8) < FIRST_CLOSING_DAY) return { closed: 0, failed: 0 };
  const month = previousMonth(today);
  const to = lastDayOfMonth(month);

  let closed = 0;
  let failed = 0;
  // Only codes leave these functions: the message of a database error carries the query's parameters.
  const failClient = async (clientId: string, code: string) => {
    failed += 1;
    await recordEvent({ level: "warn", code: "billing.close_failed", clientId, subjectType: "client", subjectId: clientId, data: { code } });
  };
  const failRun = async (error: unknown, clients: number) => {
    failed += clients;
    await recordEvent({ level: "warn", code: "billing.close_run_failed", data: { code: safeErrorCode(error) } });
  };

  try {
    const ids = await clientIdsForBilling({ month });
    const done = await closedClients(ids, month);
    for (const batch of batches(ids.filter((id) => !done.has(id)))) {
      try {
        // Before the costs: read after them, a sync ending in between would vouch for what it did not hold.
        const through = await syncedThrough();
        const costs = await loadCosts(batch, { from: month, to });
        for (const clientId of batch) {
          try {
            const client = costs.get(clientId)!;
            const period = periodCosts(client, month, to);
            const blocker = freezeBlocker(client, period, through, to);
            if (blocker) {
              await failClient(clientId, blocker);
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
            if (outcome.status === "no_rate") await failClient(clientId, "no_rate");
          } catch (error) {
            await failClient(clientId, safeErrorCode(error));
          }
        }
      } catch (error) {
        await failRun(error, batch.length);
      }
    }
  } catch (error) {
    await failRun(error, 1);
  }
  return { closed, failed };
}
