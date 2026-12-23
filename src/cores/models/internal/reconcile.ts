import { and, eq, gte, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Db, type Executor } from "@/platform/db";
import { idSchema, parseRecord, type IdRecord } from "@/platform/events/codes";
import type { JobOptions } from "@/platform/jobs";

import { mdlClientAccounts, mdlDailyActuals, mdlReconciledDays, type RECONCILE_SOURCES } from "../schema";
import { safeRecord } from "./calls";
import { addDays, coveredCalls, daySchema, inDays, utcDay, type ActivityCoverage } from "./days";
import { MissingApiKeyError } from "./errors";
import { fetchActivity, isRetryable, keyUsage, ManagementError, type ActivityRow } from "./management";
import { keyInUse, transportForMode } from "./transport";
import { proposed } from "./upsert";

export const reconcileJob = {
  name: "models.reconcile",
  // `stately`: one queued run per singleton key, which is the client, or the client and the day for a forced day.
  // 900 s cover 30 days of a 10 s request each with margin.
  options: { policy: "stately", retryLimit: 5, retryDelay: 60, retryBackoff: true, expireInSeconds: 900 },
} as const satisfies { name: string; options: JobOptions };

/** OpenRouter's `/activity` serves the last 30 complete UTC days. */
export const WINDOW_DAYS = 30;
// A day still unreconciled at this age is about to leave the window: it is worth an error.
const STALE_DAYS = 20;
// `usage - usage_daily` read this close to 00:00 UTC may belong to the day on either side of it (clocks differ, and
// the answer may be computed after the boundary), so no marker is taken. The daily run is at 02:30.
const MIDNIGHT_MARGIN_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
// A real figure this far from the estimate, in both ways at once, is worth a look.
const DRIFT_SHARE = "0.10";
const DRIFT_MINIMUM_USD = "0.50";

/** Never an amount or a key: callers that want figures read them. */
export type ReconcileResult = { status: "ok" } | { status: "failed" | "skipped"; code: string };

/** `includesEmbeddings` and `includesRerank` are test seams over `ACTIVITY_INCLUDES_EMBEDDINGS` and `ACTIVITY_INCLUDES_RERANK`. */
interface Options extends ActivityCoverage {
  now?: Date;
}

interface Context {
  db: Db;
  now: Date;
  today: string;
  coverage: ActivityCoverage;
}

const context = ({ now = new Date(), includesEmbeddings, includesRerank }: Options): Context => ({
  db: getDb(),
  now,
  today: utcDay(now),
  coverage: { includesEmbeddings, includesRerank },
});

/** A client account that can be reconciled, as it was when it was read. */
interface Account {
  clientId: string;
  /** Null for a pasted key, which is reconciled with its own cumulative usage. */
  keyHash: string | null;
  /** The UTC day the current key was stored: earlier days were paid by another key. */
  keySince: string;
  /** The UTC day a pasted key was switched off, if it is off: it still works outside the app from then on. */
  offSince: string | null;
  /** The database's time of this read: a marker taken for a key replaced meanwhile is older than the new one. */
  readAt: string;
}

/** The instance key is never reconciled: no account, or one without a usable key, has nothing to compare. */
async function loadAccount(db: Db, clientId: string): Promise<Account | null> {
  const [row] = await db
    .select({
      status: mdlClientAccounts.status,
      keyHash: mdlClientAccounts.keyHash,
      keySince: sql<string | null>`to_char(${mdlClientAccounts.keySetAt} at time zone 'utc', 'YYYY-MM-DD')`,
      disabledSince: sql<string | null>`to_char(${mdlClientAccounts.disabledAt} at time zone 'utc', 'YYYY-MM-DD')`,
      readAt: sql<string>`now()::text`,
    })
    .from(mdlClientAccounts)
    .where(eq(mdlClientAccounts.clientId, clientId));
  if (!row || row.keySince === null || (row.status !== "ready" && row.status !== "disabled")) return null;
  // A key the app created is switched off in OpenRouter itself: nobody can spend it.
  const offSince = row.status === "disabled" && row.keyHash === null ? row.disabledSince : null;
  return { clientId, keyHash: row.keyHash, keySince: row.keySince, offSince, readAt: row.readAt };
}

/**
 * Only complete days within OpenRouter's window, and only those the current key paid for. The day a key was pasted is
 * never reconciled: its total would include what the key had spent elsewhere before. A key the app created has no past.
 */
function skipCode(account: Account, day: string, today: string): "out_of_window" | "before_key" | "key_day" | "disabled" | null {
  if (day >= today || day < addDays(today, -WINDOW_DAYS)) return "out_of_window";
  if (day < account.keySince) return "before_key";
  if (account.keyHash === null && day === account.keySince) return "key_day";
  return account.offSince !== null && day >= account.offSince ? "disabled" : null;
}

/** A pasted key that is on is the one that needs a marker; one that is off is not asked anything. */
const needsMarker = (account: Account): boolean => account.keyHash === null && account.offSince === null;

/** The code of a failure to read OpenRouter; anything else is a bug or the database, and is thrown. */
function failureCode(error: unknown): string {
  if (error instanceof ManagementError) return error.code;
  if (error instanceof MissingApiKeyError) return "key_unreadable";
  throw error;
}

const dayRow = (clientId: string, day: string) => and(eq(mdlReconciledDays.clientId, clientId), eq(mdlReconciledDays.day, day));

const clientSubject = (clientId: string) => ({ clientId, subjectType: "client", subjectId: clientId }) as const;

/**
 * A pasted key that cannot be read may leave no day to fail (before its first marker they are all skipped), so the
 * read itself says it: `models.reconcile_failed` for today, once, decided by today's `alerted_at`.
 */
async function alertUnreadableKey({ db, now, today }: Context, clientId: string, code: string): Promise<void> {
  const rows = await db
    .insert(mdlReconciledDays)
    .values({ clientId, day: today, source: "key_usage", status: "open", alertedAt: now })
    .onConflictDoUpdate({ target: [mdlReconciledDays.clientId, mdlReconciledDays.day], set: { alertedAt: now }, setWhere: isNull(mdlReconciledDays.alertedAt) })
    .returning({ day: mdlReconciledDays.day });
  if (rows.length > 0) await safeRecord({ level: "warn", code: "models.reconcile_failed", ...clientSubject(clientId), data: { day: today, code } }, db);
}

/** Whether the current key has a valid marker of a day before `day`. */
async function hasMarkerBefore(db: Db, clientId: string, day: string): Promise<boolean> {
  const rows = await db.execute(sql`
    select 1 from mdl_reconciled_days s join mdl_client_accounts a on a.client_id = s.client_id
    where s.client_id = ${clientId} and s.day < ${day}::date and s.cumulative_at >= a.key_set_at limit 1
  `);
  return rows.length > 0;
}

/** The running total of the client's pasted key, or the code of why it cannot be taken. */
async function readTotal(db: Db, clientId: string): Promise<Awaited<ReturnType<typeof keyUsage>> | { code: string }> {
  try {
    const { apiKey } = await transportForMode("client", clientId, db);
    // Checked again on every run: a key stored before `setManualKey` refused it, or an instance key changed since,
    // would bill this client with what others spend.
    if (await keyInUse(db, clientId, apiKey as string)) return { code: "key_in_use" };
    return await keyUsage(apiKey as string);
  } catch (error) {
    return { code: failureCode(error) };
  }
}

/**
 * Stores today's marker of a pasted key: `usage - usage_daily` is what it had spent in total at 00:00 UTC.
 * Returns why it was not taken (the code of a failed read, or `near_midnight`), or null.
 */
async function takeMarker(ctx: Context, account: Account): Promise<string | null> {
  const { db, now, today } = ctx;
  const { clientId, readAt, keySince } = account;
  // The key day's marker would serve no day: neither that one nor the one before is ever reconciled with this key.
  if (today === keySince) return null;
  const intoDay = now.getTime() % DAY_MS;
  if (intoDay < MIDNIGHT_MARGIN_MS || DAY_MS - intoDay < MIDNIGHT_MARGIN_MS) return "near_midnight";
  const usage = await readTotal(db, clientId);
  if ("code" in usage) {
    const { code } = usage;
    console.error(`The usage of the key of client ${clientId} could not be read: ${code}`);
    // A failure that may pass by waiting is only retried, unless the key is days old and never gave a marker: every
    // day is then skipped, and nothing else would ever say that it is not being reconciled.
    const neverRead = keySince <= addDays(today, -2) && !(await hasMarkerBefore(db, clientId, addDays(today, 1)));
    if (!isRetryable(code) || neverRead) await alertUnreadableKey(ctx, clientId, code);
    return code;
  }
  const { cumulativeStartUsd, cumulativeAt } = mdlReconciledDays;
  await db
    .insert(mdlReconciledDays)
    .values({
      clientId,
      day: today,
      source: "key_usage",
      status: "open",
      cumulativeStartUsd: sql`${usage.usageUsd}::numeric - ${usage.usageDailyUsd}::numeric`,
      cumulativeAt: sql`${readAt}::timestamptz`,
    })
    .onConflictDoUpdate({
      target: [mdlReconciledDays.clientId, mdlReconciledDays.day],
      set: { source: "key_usage", cumulativeStartUsd: proposed(cumulativeStartUsd), cumulativeAt: proposed(cumulativeAt) },
    });
  return null;
}

type Reading =
  | { source: "activity"; rows: ActivityRow[] }
  | { source: "key_usage"; actualUsd: string };

type Failure = { source: (typeof RECONCILE_SOURCES)[number]; code: string };

/** Nothing to compare yet: the day is left as it is, without a failure or an alert. */
type Skip = { skipped: "near_midnight" | "no_marker_history" | "disabled" };

/**
 * A pasted key's day is the marker of the next day minus its own. Only markers read after the current key was
 * stored count: an earlier one belongs to another key.
 */
async function readByMarkers({ db, today }: Context, { clientId, offSince }: Account, day: string, markerError: string | null): Promise<Reading | Failure | Skip> {
  const next = addDays(day, 1);
  // Which of the two markers are valid, and the difference when both are.
  const [markers] = await db.execute<{ starts: boolean; ends: boolean; actual: string | null; decreased: boolean | null }>(sql`
    select s.day is not null as starts, e.day is not null as ends,
      (e.cumulative_start_usd - s.cumulative_start_usd)::text as actual,
      e.cumulative_start_usd < s.cumulative_start_usd as decreased
    from mdl_client_accounts a
    left join mdl_reconciled_days s on s.client_id = a.client_id and s.day = ${day}::date and s.cumulative_at >= a.key_set_at
    left join mdl_reconciled_days e on e.client_id = a.client_id and e.day = ${next}::date and e.cumulative_at >= a.key_set_at
    where a.client_id = ${clientId}
  `);
  // Switched off before the total that closes the day was read: it never will be, and nothing is wrong.
  if (!markers?.ends && offSince !== null && next >= offSince) return { skipped: "disabled" };
  if (!markers?.starts) {
    // Before the key's first marker there is nothing missing (a new key, or one older than the markers). After it, a
    // missing one is a gap, lost for good.
    return (await hasMarkerBefore(db, clientId, day)) ? { source: "key_usage", code: "no_marker" } : { skipped: "no_marker_history" };
  }
  // Only the next day's marker is missing. If it is today's, it can still be taken: near midnight the daily run will,
  // and a read that just failed explains the day better than `no_marker`.
  if (!markers.ends && next === today && markerError === "near_midnight") return { skipped: "near_midnight" };
  if (!markers.ends) return { source: "key_usage", code: (next === today && markerError) || "no_marker" };
  // A total that goes down is another key under the same account.
  if (markers.decreased) return { source: "key_usage", code: "cumulative_decreased" };
  return { source: "key_usage", actualUsd: markers.actual as string };
}

/** Whether we know the client's key spent something on the day. */
async function knownSpend({ db, coverage }: Context, clientId: string, day: string): Promise<boolean> {
  const [row] = await db.execute<{ spent: boolean }>(sql`
    select exists (
      select 1 from mdl_calls
      where client_id = ${clientId} and ${inDays(day, day)} and ${coveredCalls(coverage, sql`'activity'`)} and cost_state = 'known' and cost_usd > 0
    ) as spent
  `);
  return row?.spent === true;
}

async function readDay(ctx: Context, account: Account, day: string, markerError: string | null): Promise<Reading | Failure | Skip> {
  if (account.keyHash === null) return readByMarkers(ctx, account, day, markerError);
  let rows: ActivityRow[];
  try {
    rows = await fetchActivity(account.keyHash, day);
  } catch (error) {
    return { source: "activity", code: failureCode(error) };
  }
  // No rows where money was spent is a late or mistaken answer, not a real zero.
  if (rows.length === 0 && (await knownSpend(ctx, account.clientId, day))) return { source: "activity", code: "empty_activity" };
  return { source: "activity", rows };
}

/**
 * Creates the day's row if it is missing and locks it, so reconciliations of the same day write one after the
 * other. Returns what the row said before, whether its figure was read after `startedAt` and whether it is above 0.
 */
async function lockDay(tx: Executor, clientId: string, day: string, source: Failure["source"], startedAt: string) {
  await tx.insert(mdlReconciledDays).values({ clientId, day, source, status: "open" }).onConflictDoNothing();
  const [row] = await tx
    .select({
      status: mdlReconciledDays.status,
      alertedAt: mdlReconciledDays.alertedAt,
      newer: sql<boolean | null>`fetched_at > ${startedAt}::timestamptz`,
      charged: sql<boolean | null>`actual_usd > 0`,
    })
    .from(mdlReconciledDays)
    .where(dayRow(clientId, day))
    .for("update");
  return row as NonNullable<typeof row>;
}

/** A real figure is never lost because reading it again failed: only a log says so. */
const logKept = (clientId: string, day: string, code: string) => console.error(`Day ${day} of client ${clientId} could not be reconciled again: ${code}`);

/**
 * Replaces the day's real figures, closes the calls they stand for and records a first, large deviation. Returns the
 * code of why the reading was not taken, or null.
 */
async function writeReading(tx: Executor, { coverage }: Context, { clientId }: Account, day: string, reading: Reading, startedAt: string): Promise<string | null> {
  const before = await lockDay(tx, clientId, day, reading.source, startedAt);
  // The lock orders the writes, not the readings: one that started later has already written a fresher figure.
  if (before.status === "ok" && before.newer) return null;
  // No rows after a real figure is a late or mistaken answer. Asked here, with the row locked, and not when it was read.
  if (before.status === "ok" && before.charged && reading.source === "activity" && reading.rows.length === 0) {
    logKept(clientId, day, "empty_activity");
    return "empty_activity";
  }
  await tx.delete(mdlDailyActuals).where(and(eq(mdlDailyActuals.clientId, clientId), eq(mdlDailyActuals.day, day)));
  if (reading.source === "key_usage") {
    await tx.insert(mdlDailyActuals).values({ clientId, day, model: "*", usageUsd: reading.actualUsd });
  } else if (reading.rows.length > 0) {
    // One row per model and endpoint comes in; the sums are `numeric`, never floats.
    await tx.execute(sql`
      insert into mdl_daily_actuals (client_id, day, model, usage_usd, requests, prompt_tokens, completion_tokens)
      select ${clientId}, ${day}::date, r.model, sum(r."usageUsd"), sum(r.requests), sum(r."promptTokens"), sum(r."completionTokens")
      from jsonb_to_recordset(${JSON.stringify(reading.rows)}::text::jsonb)
        as r(model text, "usageUsd" numeric, requests bigint, "promptTokens" bigint, "completionTokens" bigint)
      group by r.model
    `);
  }
  const covered = sql`client_id = ${clientId} and ${inDays(day, day)} and ${coveredCalls(coverage, sql`${reading.source}::text`)}`;
  const [figures] = await tx
    .update(mdlReconciledDays)
    .set({
      source: reading.source,
      status: "ok",
      estimateUsd: sql`(select coalesce(sum(cost_usd), 0) from mdl_calls where ${covered} and cost_state = 'known')`,
      actualUsd: sql`(select coalesce(sum(usage_usd), 0) from mdl_daily_actuals where client_id = ${clientId} and day = ${day}::date)`,
      errorCode: null,
      fetchedAt: sql`${startedAt}::timestamptz`,
      alertedAt: null,
    })
    .where(dayRow(clientId, day))
    .returning({
      estimateUsd: sql<string>`estimate_usd::text`,
      actualUsd: sql<string>`actual_usd::text`,
      drifted: sql<boolean>`abs(actual_usd - estimate_usd) > estimate_usd * ${sql.raw(DRIFT_SHARE)} and abs(actual_usd - estimate_usd) > ${sql.raw(DRIFT_MINIMUM_USD)}`,
    });
  // The day is paid and counted: a cost still being looked up will not change what is billed.
  await tx.execute(sql`
    update mdl_calls set cost_state = 'unavailable', error_code = coalesce(error_code, 'superseded_by_activity')
    where ${covered} and cost_state = 'pending'
  `);
  // Only on the way to `ok`: repeating a day does not repeat the event.
  if (before.status !== "ok" && figures?.drifted) {
    const { estimateUsd, actualUsd } = figures;
    await safeRecord({ level: "info", code: "models.reconcile_drift", ...clientSubject(clientId), data: { day, estimateUsd, actualUsd } }, tx);
  }
  return null;
}

async function writeFailure(tx: Executor, { now, today }: Context, { clientId }: Account, day: string, { source, code }: Failure, startedAt: string): Promise<void> {
  const before = await lockDay(tx, clientId, day, source, startedAt);
  if (before.status === "ok") {
    logKept(clientId, day, code);
    return;
  }
  await tx
    .update(mdlReconciledDays)
    .set({ source, status: "failed", errorCode: code, alertedAt: before.alertedAt ?? now })
    .where(dayRow(clientId, day));
  if (before.alertedAt !== null) return;
  // A day that first fails when it is already old gets the error at once: its `alerted_at` would keep it from ever getting one.
  const stale = day <= addDays(today, -STALE_DAYS);
  await safeRecord(
    stale
      ? { level: "error", code: "models.reconcile_stale", ...clientSubject(clientId), data: { day } }
      : { level: "warn", code: "models.reconcile_failed", ...clientSubject(clientId), data: { day, code } },
    tx,
  );
}

/** Reads OpenRouter outside any transaction, then writes the day in a short one. */
async function reconcileDay(ctx: Context, account: Account, day: string, markerError: string | null): Promise<ReconcileResult> {
  // The database's clock, the one every process shares.
  const [clock] = await ctx.db.execute<{ started: string }>(sql`select clock_timestamp()::text as started`);
  const startedAt = clock?.started as string;
  const reading = await readDay(ctx, account, day, markerError);
  if ("skipped" in reading) return { status: "skipped", code: reading.skipped };
  if ("code" in reading) {
    await ctx.db.transaction((tx) => writeFailure(tx, ctx, account, day, reading, startedAt));
    return { status: "failed", code: reading.code };
  }
  const refused = await ctx.db.transaction((tx) => writeReading(tx, ctx, account, day, reading, startedAt));
  return refused === null ? { status: "ok" } : { status: "failed", code: refused };
}

/** Reconciles one complete UTC day of a client with its own OpenRouter account (MDL-D19). Takes no Scope: jobs and the CLI. */
export async function reconcileClientDay(clientId: string, day: string, options: Options = {}): Promise<ReconcileResult> {
  parseRecord(z.strictObject({ clientId: idSchema, day: daySchema }), { clientId, day }, "reconciliation");
  const ctx = context(options);
  const account = await loadAccount(ctx.db, clientId);
  if (!account) return { status: "skipped", code: "no_account" };
  const skipped = skipCode(account, day, ctx.today);
  if (skipped) return { status: "skipped", code: skipped };
  const markerError = needsMarker(account) ? await takeMarker(ctx, account) : null;
  return reconcileDay(ctx, account, day, markerError);
}

/** Yesterday and the day before always (figures settle late), plus every day of the window not reconciled yet. */
async function dueDays({ db, today }: Context, { clientId, keySince }: Account): Promise<string[]> {
  const windowStart = addDays(today, -WINDOW_DAYS);
  const from = keySince > windowStart ? keySince : windowStart;
  const rows = await db
    .select({ day: mdlReconciledDays.day })
    .from(mdlReconciledDays)
    .where(and(eq(mdlReconciledDays.clientId, clientId), eq(mdlReconciledDays.status, "ok"), gte(mdlReconciledDays.day, from)));
  const done = new Set(rows.map((row) => row.day));
  const days: string[] = [];
  for (let day = from; day < today; day = addDays(day, 1)) {
    if (day >= addDays(today, -2) || !done.has(day)) days.push(day);
  }
  return days;
}

/** Records `models.reconcile_stale` once for each day about to leave the window unreconciled. */
async function alertStale({ db, now, today }: Context, { clientId, keyHash, keySince, offSince }: Account): Promise<void> {
  const rows = await db
    .update(mdlReconciledDays)
    .set({ alertedAt: now })
    .where(
      and(
        eq(mdlReconciledDays.clientId, clientId),
        ne(mdlReconciledDays.status, "ok"),
        lte(mdlReconciledDays.day, addDays(today, -STALE_DAYS)),
        gte(mdlReconciledDays.day, addDays(today, -WINDOW_DAYS)),
        // Earlier days were paid by another key: nothing can reconcile them now.
        gte(mdlReconciledDays.day, keySince),
        // The key day of a pasted key may keep the previous key's marker row: it is not this key's to reconcile.
        keyHash === null ? ne(mdlReconciledDays.day, keySince) : undefined,
        // The day before it was switched off may never get its closing total either.
        offSince === null ? undefined : lt(mdlReconciledDays.day, addDays(offSince, -1)),
        // A row left only by the alert of an unreadable key: no marker and never attempted, so not a day to close.
        sql`not (status = 'open' and cumulative_at is null)`,
        // An earlier alert is the one of the first failure; one from this age on is this one.
        sql`(alerted_at is null or alerted_at < (day + ${sql.raw(String(STALE_DAYS))})::timestamp at time zone 'utc')`,
      ),
    )
    .returning({ day: mdlReconciledDays.day });
  for (const { day } of rows) {
    await safeRecord({ level: "error", code: "models.reconcile_stale", ...clientSubject(clientId), data: { day } }, db);
  }
}

/** Thrown to make pg-boss retry; the message is the code alone. */
class ReconcileRetry extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "ReconcileRetry";
  }
}

/**
 * Handler of the `models.reconcile` job, `{ clientId, day? }`: that day, or all that is due. The days that worked
 * stay written; if any failure may pass by waiting, it throws at the end so the job runs again.
 */
export async function reconcileClient(data: IdRecord, options: Options = {}): Promise<void> {
  const parsed = z.object({ clientId: idSchema, day: daySchema.optional() }).safeParse(data);
  if (!parsed.success) return;
  const { clientId, day: forced } = parsed.data;
  const ctx = context(options);
  const account = await loadAccount(ctx.db, clientId);
  if (!account) return;

  // Once per run, even with no day to reconcile: tomorrow needs today's.
  const markerError = needsMarker(account) ? await takeMarker(ctx, account) : null;
  let retry = markerError !== null && isRetryable(markerError) ? markerError : undefined;
  const days = forced === undefined ? await dueDays(ctx, account) : [forced];
  for (const day of days.filter((candidate) => skipCode(account, candidate, ctx.today) === null)) {
    const result = await reconcileDay(ctx, account, day, markerError);
    if (result.status === "failed" && isRetryable(result.code)) retry ??= result.code;
  }
  await alertStale(ctx, account);
  if (retry !== undefined) throw new ReconcileRetry(retry);
}
