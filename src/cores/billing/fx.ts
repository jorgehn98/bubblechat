import { desc, gte, lt, max } from "drizzle-orm";

import { getDb, safeErrorCode } from "@/platform/db";
import { record as recordEvent } from "@/platform/events";
import { sendJob, type JobMeta, type JobOptions } from "@/platform/jobs";
import { compare, mul, sub } from "@/platform/money";

import type { FxRate } from "./internal/conversion";
import { EcbError, fetchEcbRates } from "./internal/ecb";
import { addDays, daysBetween, previousMonth, previousWeekday } from "./internal/periods";
import { bilFxRates } from "./schema";

export const fetchFxJob = {
  name: "billing.fetch-fx",
  // The ECB publishes around 16:00 CET/CEST, which is 15:00 UTC in winter and 14:00 UTC in summer: 15:30 UTC is
  // after it in both, and 21:30 UTC is a second try for a late one. Its API is often slow or down for minutes around the
  // publication: three retries, 5 to 10, 10 to 20 and 20 to 40 minutes after each failure, end long before the next run.
  // `stately` makes the startup send's singleton key hold: a second send while one is queued is dropped.
  options: { cron: "30 15,21 * * *", policy: "stately", retryLimit: 3, retryDelay: 300, retryBackoff: true, expireInSeconds: 300 },
} as const satisfies { name: string; options: JobOptions };

/** How far back a normal run asks: a week of holidays plus margin. */
const LOOKBACK_DAYS = 10;
/** The furthest back a run goes to fill a gap, so a long stop does not ask for a year. */
const MAX_GAP_DAYS = 62;
/**
 * A rate is compared with the previous known one only when that one is at most this many calendar days earlier: after
 * a longer stop the anchor says nothing about today's market, and a real move would refuse every fetch for ever.
 */
const MAX_ANCHOR_AGE_DAYS = 14;
/** A rate that moves more than this from the previous known one in a day or a few is refused, with its whole answer. */
const MAX_JUMP_PERCENT = "15";

const utcDay = (now: Date) => now.toISOString().slice(0, 10);

async function latestStoredDay(): Promise<string | null> {
  const [row] = await getDb().select({ day: max(bilFxRates.day) }).from(bilFxRates);
  return row?.day ?? null;
}

/**
 * Where a run starts asking: the last 10 days, or the day after the latest stored one when that is older (a gap
 * after a long stop), never more than 62 days back. An empty table starts 10 days before the first day of the previous
 * month, so that a month opening on a weekend or a holiday has an earlier rate to take (BIL-D4). That first fill is at
 * most 71 days and the 62-day limit does not cut it: on the last days of a month it would leave no margin.
 */
function fetchFrom(today: string, latest: string | null): string {
  if (latest === null) return addDays(previousMonth(today), -LOOKBACK_DAYS);
  const wanted = [addDays(today, -LOOKBACK_DAYS), addDays(latest, 1)].toSorted()[0] as string;
  const floor = addDays(today, -MAX_GAP_DAYS);
  return wanted < floor ? floor : wanted;
}

/**
 * Refuses the answer when a new rate jumps more than 15 % from the one before it: a stored rate, or the previous
 * day of the same answer, as long as it is at most 14 days earlier. The timeline is what is stored from `from` on,
 * the last stored day before it, and the new days.
 */
async function assertPlausible(rates: readonly FxRate[], from: string): Promise<void> {
  const db = getDb();
  const [before] = await db.select({ day: bilFxRates.day, usdPerEur: bilFxRates.usdPerEur }).from(bilFxRates).where(lt(bilFxRates.day, from)).orderBy(desc(bilFxRates.day)).limit(1);
  const storedRows = await db.select({ day: bilFxRates.day, usdPerEur: bilFxRates.usdPerEur }).from(bilFxRates).where(gte(bilFxRates.day, from));
  const stored = new Set(storedRows.map((rate) => rate.day));
  const timeline = new Map<string, string>();
  for (const rate of [...(before ? [before] : []), ...storedRows, ...rates.filter((fresh) => !stored.has(fresh.day))]) timeline.set(rate.day, rate.usdPerEur);
  const days = [...timeline.keys()].toSorted();
  for (const [index, day] of days.entries()) {
    const previous = days[index - 1];
    if (previous === undefined || stored.has(day) || day === before?.day) continue;
    if (daysBetween(previous, day) > MAX_ANCHOR_AGE_DAYS) continue;
    const [now, then] = [timeline.get(day) as string, timeline.get(previous) as string];
    const moved = compare(now, then) < 0 ? sub(then, now) : sub(now, then);
    if (compare(mul(moved, "100"), mul(then, MAX_JUMP_PERCENT)) > 0) throw new EcbError("implausible_rate");
  }
}

/**
 * Stores the ECB rates that are missing. Asks for the last 10 days, or, while the table is empty, from 10
 * days before the first day of the previous month. Days already stored are never overwritten: a rate does not change once
 * published (BIL-D4). A failed request records `billing.fx_failed` with its code and returns: the stored rates
 * keep serving, and the next run tries again. Handler of `fetchFxJob`, which passes its `meta`: while the job has
 * retries left a failure is thrown for it to try again, and only the last one is recorded. `now` is a seam for tests.
 */
export async function fetchFxRates(options: { now?: Date; meta?: JobMeta } = {}): Promise<{ inserted: number } | { code: string }> {
  const today = utcDay(options.now ?? new Date());
  // Every database call is inside the try: its error is recorded as a code, never as its message.
  try {
    const from = fetchFrom(today, await latestStoredDay());
    const rates = await fetchEcbRates({ from, to: today });
    if (rates.length === 0) return { inserted: 0 };
    await assertPlausible(rates, from);
    const stored = await getDb().insert(bilFxRates).values(rates).onConflictDoNothing().returning({ day: bilFxRates.day });
    return { inserted: stored.length };
  } catch (error) {
    if (options.meta && options.meta.retryCount < options.meta.retryLimit) throw error;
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
