import { max } from "drizzle-orm";

import { getDb, safeErrorCode } from "@/platform/db";
import { record as recordEvent } from "@/platform/events";
import { sendJob, type JobOptions } from "@/platform/jobs";

import { EcbError, fetchEcbRates } from "./internal/ecb";
import { addDays, previousMonth, previousWeekday } from "./internal/periods";
import { bilFxRates } from "./schema";

export const fetchFxJob = {
  name: "billing.fetch-fx",
  // The ECB publishes around 16:00 CET, which is 15:00 or 16:00 UTC: two runs a day, one after the
  // publication and one in the evening for a late one. No retries, the next run takes up what is missing.
  // `stately` makes the startup send's singleton key hold: a second send while one is queued is dropped.
  options: { cron: "30 15,21 * * *", policy: "stately", retryLimit: 0, expireInSeconds: 300 },
} as const satisfies { name: string; options: JobOptions };

/** How far back a normal run asks: a week of holidays plus margin. */
const LOOKBACK_DAYS = 10;

const utcDay = (now: Date) => now.toISOString().slice(0, 10);

async function latestStoredDay(): Promise<string | null> {
  const [row] = await getDb().select({ day: max(bilFxRates.day) }).from(bilFxRates);
  return row?.day ?? null;
}

/**
 * Stores the ECB rates that are missing. Asks for the last 10 days, or, while the table is empty, from the
 * first day of the previous month. Days already stored are never overwritten: a rate does not change once
 * published (BIL-D4). A failed request records `billing.fx_failed` with its code and returns: the stored rates
 * keep serving, and the next run tries again. Handler of `fetchFxJob`; `now` is a seam for tests.
 */
export async function fetchFxRates(options: { now?: Date } = {}): Promise<{ inserted: number } | { code: string }> {
  const today = utcDay(options.now ?? new Date());
  const from = (await latestStoredDay()) === null ? previousMonth(today) : addDays(today, -LOOKBACK_DAYS);
  try {
    const rates = await fetchEcbRates({ from, to: today });
    if (rates.length === 0) return { inserted: 0 };
    const stored = await getDb().insert(bilFxRates).values(rates).onConflictDoNothing().returning({ day: bilFxRates.day });
    return { inserted: stored.length };
  } catch (error) {
    // Only a code: the message of a database error carries the query's parameters.
    const code = error instanceof EcbError ? error.code : safeErrorCode(error);
    await recordEvent({ level: "warn", code: "billing.fx_failed", data: { code } });
    return { code };
  }
}

/**
 * At startup: queues a fetch when the latest stored rate is older than the previous weekday (or there is none),
 * so a fresh install or a long stop does not wait for the next cron run. Never throws: a failure here must
 * not stop the server, and only its code is logged. Call it after the job queue has started.
 */
export async function ensureFxRates(options: { now?: Date } = {}): Promise<boolean> {
  try {
    const latest = await latestStoredDay();
    if (latest !== null && latest >= previousWeekday(utcDay(options.now ?? new Date()))) return false;
    // One queued fetch at a time, whoever asks.
    await sendJob(fetchFxJob.name, {}, { singletonKey: "startup" });
    return true;
  } catch (error) {
    console.error(`Could not check the exchange rates: ${safeErrorCode(error)}`);
    return false;
  }
}
