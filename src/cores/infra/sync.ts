import { eq, sql } from "drizzle-orm";
import { TransactionRollbackError } from "drizzle-orm/errors";

import { record as recordEvent } from "@/platform/events";
import { getDb, safeErrorCode } from "@/platform/db";
import type { JobOptions } from "@/platform/jobs";

import { CONNECTION_ID, connectionSubject, openConnection } from "./internal/common";
import { addDays, dayOf, firstOfPreviousMonth } from "./internal/days";
import { MAX_QUANTITY, OTHER_MEASUREMENT } from "./internal/measurements";
import { railwayApi, RailwayError, type Sleep, type UsageRow } from "./internal/railway";
import { infConnection, infUsageDaily } from "./schema";

export const syncJob = {
  name: "infra.sync",
  // Hourly at :20. `stately`: a run queued or running swallows the next send (the cron's or the panel's), so passes
  // never pile up. No retries: the next hour takes up where this one stopped. A pass is at most 62 requests.
  options: { cron: "20 * * * *", policy: "stately", retryLimit: 0, expireInSeconds: 3600 },
} as const satisfies { name: string; options: JobOptions };

/** The most days a pass asks for: the previous month and this one are at most 62, and Railway keeps 90. */
const MAX_DAYS = 62;

/** The most `infra.unknown_measurement` events one pass records, and the most measurements the connection remembers having told. */
const MAX_UNKNOWN_EVENTS = 10;
const MAX_REPORTED = 50;

export interface SyncOptions {
  /** Waits out a `Retry-After`; the tests pass one that does not sleep. */
  sleep?: Sleep;
  now?: () => Date;
}

export interface SyncResult {
  /** The days stored in this pass. */
  days: number;
  /** Absent when the pass reached today or there was nothing to do. */
  failed?: string;
}

/** The rows of a day, summed by project, service and measurement. A sum out of range is a corrupt answer, not a day to store. */
function rowsOfDay(day: string, usage: readonly UsageRow[]) {
  const sums = new Map<string, { projectId: string; serviceId: string; measurement: string; quantity: number }>();
  for (const row of usage) {
    const key = JSON.stringify([row.projectId, row.serviceId, row.measurement]);
    const sum = sums.get(key);
    if (sum) sum.quantity += row.value;
    else sums.set(key, { projectId: row.projectId, serviceId: row.serviceId, measurement: row.measurement, quantity: row.value });
  }
  for (const sum of sums.values()) if (!(sum.quantity <= MAX_QUANTITY)) throw new RailwayError("invalid_response");
  // `String` of a float is exact for the column (`1e-7` is a valid numeric); Postgres rounds to its 8 decimals.
  return [...sums.values()].map((sum) => ({ day, ...sum, quantity: String(sum.quantity) }));
}

/**
 * Tells of an unknown measurement with `infra.unknown_measurement`, once for as long as the connection lasts: the claim is
 * one update that adds it to the connection's list (up to 50) only if it is not there, so two passes at once tell it once.
 * Every measurement of odd shape shares one key and one event (INF-D3). True if the event was recorded.
 */
async function reportUnknown(workspaceId: string, key: string): Promise<boolean> {
  // One transaction: if the event cannot be written, the measurement is not left marked as told.
  return getDb().transaction(async (tx) => {
    const claimed = await tx
      .update(infConnection)
      .set({ reportedMeasurements: sql`array_append(${infConnection.reportedMeasurements}, ${key})` })
      .where(
        sql`${infConnection.id} = ${CONNECTION_ID} and ${infConnection.workspaceId} = ${workspaceId}
          and not (${key} = any(${infConnection.reportedMeasurements})) and cardinality(${infConnection.reportedMeasurements}) < ${MAX_REPORTED}`,
      )
      .returning({ id: infConnection.id });
    if (claimed.length === 0) return false;
    const recorded = await recordEvent(
      {
        level: "warn",
        code: "infra.unknown_measurement",
        subjectType: connectionSubject.type,
        subjectId: connectionSubject.id,
        // Only a name of the shape of one is recorded: it is the third party's text.
        data: key === OTHER_MEASUREMENT ? {} : { measurement: key },
      },
      tx,
    );
    // recordEvent swallows its own failure and answers false: that undoes the claim, and the next pass tries again.
    if (!recorded) tx.rollback();
    return true;
  }).catch((error: unknown) => {
    if (error instanceof TransactionRollbackError) return false;
    throw error;
  });
}

/**
 * Rewrites one day. False if the connection is gone or points to another workspace than the one read: then nothing is
 * written. `resumedAt` is set by a pass that left days it can no longer read: the coverage starts again there.
 */
async function storeDay(workspaceId: string, day: string, rows: ReturnType<typeof rowsOfDay>, resumedAt: string | null): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    // The lock orders two passes at once: the second rewrites the day after the first.
    const [current] = await tx.select({ workspaceId: infConnection.workspaceId }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID)).for("update");
    if (current?.workspaceId !== workspaceId) return false;
    await tx.delete(infUsageDaily).where(eq(infUsageDaily.day, day));
    if (rows.length > 0) await tx.insert(infUsageDaily).values(rows);
    await tx
      .update(infConnection)
      .set({
        // `least` and `greatest` ignore a null: the first day stored sets both. The coverage has no holes (INF-D8).
        syncedFrom: sql`greatest(least(${infConnection.syncedFrom}, ${day}::date), ${resumedAt}::date)`,
        syncedThrough: sql`greatest(${infConnection.syncedThrough}, ${day}::date)`,
        lastSyncAt: new Date(),
      })
      .where(eq(infConnection.id, CONNECTION_ID));
    return true;
  });
}

/** Marks the connection failed with the code, and records `infra.sync_failed` only if it was not failed already. Never throws. */
async function markFailed(workspaceId: string, code: string): Promise<void> {
  try {
    await getDb().transaction(async (tx) => {
      const [current] = await tx.select({ workspaceId: infConnection.workspaceId, status: infConnection.status }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID)).for("update");
      if (current?.workspaceId !== workspaceId) return;
      await tx.update(infConnection).set({ status: "failed", lastErrorCode: code, updatedAt: new Date() }).where(eq(infConnection.id, CONNECTION_ID));
      if (current.status !== "failed") {
        await recordEvent({ level: "warn", code: "infra.sync_failed", subjectType: connectionSubject.type, subjectId: connectionSubject.id, data: { code } }, tx);
      }
    });
  } catch (error) {
    console.error(`Could not record the failure of the Railway sync: ${safeErrorCode(error)}`);
  }
}

/**
 * The job `infra.sync`, and what the CLI of stage 5 calls (it starts no queue): asks Railway for the usage of each UTC
 * day from the day before the last one synced to today, or from the first day of the previous month if none, at most
 * 62 requests, and rewrites each day in its own transaction. The day before is asked again because Railway may complete a
 * day after it ended (INF-D6). Without a connection it does nothing.
 *
 * A failure keeps what was stored, leaves the connection `failed` with its code and records `infra.sync_failed` once until
 * a pass succeeds; the next pass starts again from the last good day. A measurement that was not asked for is ignored
 * and told once with `infra.unknown_measurement` (INF-D3). Never throws for what Railway or the database does: the result
 * says it (`failed`), and if even the connection cannot be read that is `internal`.
 */
export async function syncRailway(options: SyncOptions = {}): Promise<SyncResult> {
  let connection;
  try {
    connection = await openConnection();
  } catch (error) {
    console.error(`The Railway sync could not read its connection: ${safeErrorCode(error)}`);
    return { days: 0, failed: "internal" };
  }
  if (connection === undefined) return { days: 0 };
  const { workspaceId } = connection;
  if (connection.token === null) {
    await markFailed(workspaceId, "token_unreadable");
    return { days: 0, failed: "token_unreadable" };
  }

  const today = dayOf((options.now ?? (() => new Date()))());
  const earliest = addDays(today, -(MAX_DAYS - 1));
  const first = connection.syncedThrough === null ? firstOfPreviousMonth(today) : addDays(connection.syncedThrough, -1);
  // The last day stored is older than anything this pass may ask for: what lies between is lost.
  const resumedAt = connection.syncedThrough !== null && connection.syncedThrough < earliest ? earliest : null;
  const api = railwayApi(connection.token, workspaceId, options.sleep ? { sleep: options.sleep } : {});
  const seen = new Set<string>();
  let events = 0;
  let days = 0;
  try {
    for (let day = first < earliest ? earliest : first; day <= today; day = addDays(day, 1)) {
      const usage = await api.usage(day);
      const rows = rowsOfDay(day, usage.rows);
      for (const key of usage.unknown) {
        if (seen.has(key) || events >= MAX_UNKNOWN_EVENTS) continue;
        seen.add(key);
        if (await reportUnknown(workspaceId, key)) events++;
      }
      // The connection changed or went while the day was read: the pass has no connection to report on.
      if (!(await storeDay(workspaceId, day, rows, resumedAt))) return { days };
      days++;
    }
    await getDb().update(infConnection).set({ status: "ready", lastErrorCode: null, updatedAt: new Date() }).where(eq(infConnection.workspaceId, workspaceId));
  } catch (error) {
    const code = error instanceof RailwayError ? error.code : "internal";
    if (!(error instanceof RailwayError)) console.error(`The Railway sync failed: ${safeErrorCode(error)}`);
    await markFailed(workspaceId, code);
    return { days, failed: code };
  }
  return { days };
}
