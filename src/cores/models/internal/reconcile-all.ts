import { inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb, safeErrorCode, type Db } from "@/platform/db";
import { assertAdmin, InvalidInputError, parseInput, type Scope } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";
import { sendJob, type JobOptions } from "@/platform/jobs";

import { mdlClientAccounts } from "../schema";
import { addDays, daySchema, utcDay } from "./days";
import { reconcileJob, WINDOW_DAYS } from "./reconcile";
import { instant } from "./spend";

export const reconcileAllJob = {
  name: "models.reconcile-all",
  // 02:30 UTC: the previous UTC day is complete.
  options: { cron: "30 2 * * *", retryLimit: 2, retryDelay: 60, retryBackoff: true, expireInSeconds: 300 },
} as const satisfies { name: string; options: JobOptions };

// Rows per statement, so a backlog never becomes one huge write.
const SWEEP_BATCH = 5000;

async function sweep(db: Db, due: SQL, set: SQL): Promise<number> {
  let total = 0;
  for (;;) {
    // `due` again outside the subquery: a row settled in between is checked again and left alone.
    const { count } = await db.execute(sql`update mdl_calls set ${set} where id in (select id from mdl_calls where ${due} limit ${SWEEP_BATCH}) and ${due}`);
    total += count;
    if (count < SWEEP_BATCH) return total;
  }
}

/** The clients with an account of their own to reconcile: the instance key is never reconciled. */
export async function reconcilableClients(): Promise<string[]> {
  const accounts = await getDb()
    .select({ clientId: mdlClientAccounts.clientId })
    .from(mdlClientAccounts)
    .where(inArray(mdlClientAccounts.status, ["ready", "disabled"]));
  return accounts.map((account) => account.clientId);
}

/** A day asked for by hand: a valid date among the last 30 complete UTC days. InvalidInputError otherwise. */
function assertAskable(day: string, today: string): void {
  if (day >= today || day < addDays(today, -WINDOW_DAYS)) throw new InvalidInputError({ day: "out_of_window" });
}

/**
 * The days a reconciliation by hand covers (the CLI's, without a Scope): the one asked for, or else yesterday and the
 * day before, whose figures settle late. InvalidInputError for a day that is not a date or is outside the window.
 */
export function daysToReconcile(day?: string, now = new Date()): string[] {
  const today = utcDay(now);
  if (day === undefined) return [addDays(today, -1), addDays(today, -2)];
  // Parsed as a field, so a refusal names `day`.
  assertAskable(parseInput(z.object({ day: daySchema }), { day }).day, today);
  return [day];
}

/**
 * Handler of the daily job (MDL-D20): closes the rows nothing will close any more, of every client, and queues the
 * reconciliation of each one with its own account. A late settlement can still give a swept call its known cost.
 */
export async function reconcileAll({ now = new Date() }: { now?: Date } = {}): Promise<void> {
  const db = getDb();
  const abandoned = await sweep(
    db,
    sql`outcome = 'started' and at < ${instant(now)} - interval '1 hour'`,
    sql`outcome = 'failed', error_code = coalesce(error_code, 'abandoned')`,
  );
  const exhausted = await sweep(
    db,
    // Longer than the settle job retries for (MDL-D3).
    sql`cost_state = 'pending' and at < ${instant(now)} - interval '6 hours'`,
    sql`cost_state = 'unavailable', error_code = coalesce(error_code, 'settle_exhausted')`,
  );
  if (abandoned > 0 || exhausted > 0) console.warn(`Model call sweep: ${abandoned} abandoned, ${exhausted} left without a cost`);

  for (const clientId of await reconcilableClients()) await sendJob(reconcileJob.name, { clientId }, { singletonKey: clientId });
}

const reconcileNowSchema = z.strictObject({ clientId: idSchema.optional(), day: daySchema.optional() });

/**
 * Queues a reconciliation now: of one client (all that is due, or one of the last 30 complete days) or, without
 * a client, the daily run. `queued` is false when the queue drops it (one already waits) or does not answer.
 */
export async function reconcileNow(scope: Scope, input: { clientId?: string; day?: string } = {}): Promise<{ queued: boolean }> {
  assertAdmin(scope);
  const { clientId, day } = parseInput(reconcileNowSchema, input);
  if (day !== undefined) {
    if (clientId === undefined) throw new InvalidInputError({ day: "client_required" });
    assertAskable(day, utcDay(new Date()));
  }
  try {
    if (clientId === undefined) return { queued: (await sendJob(reconcileAllJob.name)) !== null };
    // A forced day has its own singleton key: with the client's, a queued one would make the queue drop the daily
    // run, or the other way round. Two runs of one client at once are safe, each day's row is locked (MDL-D19).
    const singletonKey = day === undefined ? clientId : `${clientId}:${day}`;
    const id = await sendJob(reconcileJob.name, { clientId, ...(day === undefined ? {} : { day }) }, { singletonKey });
    return { queued: id !== null };
  } catch (error) {
    console.error(`Reconciliation could not be queued: ${safeErrorCode(error)}`);
    return { queued: false };
  }
}
