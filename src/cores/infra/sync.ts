import { eq, sql } from "drizzle-orm";

import { record as recordEvent } from "@/platform/events";
import { getDb, safeErrorCode } from "@/platform/db";
import type { JobOptions } from "@/platform/jobs";

import { CONNECTION_ID, connectionSubject, openConnection } from "./internal/common";
import { addDays, dayOf, firstOfPreviousMonth } from "./internal/days";
import { isMeasurement } from "./internal/measurements";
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

const MEASUREMENT_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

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

/** The rows of a day, summed by project, service and measurement, and the names of the measurements nobody priced. */
function rowsOfDay(day: string, usage: readonly UsageRow[], unknown: Set<string>) {
  const sums = new Map<string, { projectId: string; serviceId: string; measurement: string; quantity: number }>();
  for (const row of usage) {
    if (!isMeasurement(row.measurement)) {
      unknown.add(row.measurement);
      continue;
    }
    const key = JSON.stringify([row.projectId, row.serviceId, row.measurement]);
    const sum = sums.get(key);
    if (sum) sum.quantity += row.value;
    else sums.set(key, { projectId: row.projectId, serviceId: row.serviceId, measurement: row.measurement, quantity: row.value });
  }
  // `String` of a float is exact for the column (`1e-7` is a valid numeric); Postgres rounds to its 8 decimals.
  return [...sums.values()].map((sum) => ({ day, ...sum, quantity: String(sum.quantity) }));
}

/** Rewrites one day. False if the connection is gone or points to another workspace than the one read: then nothing is written. */
async function storeDay(workspaceId: string, day: string, rows: ReturnType<typeof rowsOfDay>): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    // The lock orders two passes at once: the second rewrites the day after the first.
    const [current] = await tx.select({ workspaceId: infConnection.workspaceId }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID)).for("update");
    if (current?.workspaceId !== workspaceId) return false;
    await tx.delete(infUsageDaily).where(eq(infUsageDaily.day, day));
    if (rows.length > 0) await tx.insert(infUsageDaily).values(rows);
    await tx
      .update(infConnection)
      .set({ syncedThrough: sql`greatest(coalesce(${infConnection.syncedThrough}, ${day}::date), ${day}::date)`, lastSyncAt: new Date() })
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
 * day from the last day synced (included) to today, or from the first day of the previous month if none, at most
 * 62 requests, and rewrites each day in its own transaction. Without a connection it does nothing.
 *
 * A failure keeps what was stored, leaves the connection `failed` with its code and records `infra.sync_failed` once until
 * a pass succeeds; the next pass starts again from the last good day. A measurement Railway returns that was not asked
 * for is ignored with `infra.unknown_measurement`, once per measurement and pass. Never throws for what Railway or the
 * database does: the result says it.
 */
export async function syncRailway(options: SyncOptions = {}): Promise<SyncResult> {
  const connection = await openConnection();
  if (connection === undefined) return { days: 0 };
  const { workspaceId } = connection;
  if (connection.token === null) {
    await markFailed(workspaceId, "token_unreadable");
    return { days: 0, failed: "token_unreadable" };
  }

  const today = dayOf((options.now ?? (() => new Date()))());
  const earliest = addDays(today, -(MAX_DAYS - 1));
  const first = connection.syncedThrough ?? firstOfPreviousMonth(today);
  const api = railwayApi(connection.token, workspaceId, options.sleep ? { sleep: options.sleep } : {});
  const unknown = new Set<string>();
  const reported = new Set<string>();
  let days = 0;
  try {
    for (let day = first < earliest ? earliest : first; day <= today; day = addDays(day, 1)) {
      const rows = rowsOfDay(day, await api.usage(day), unknown);
      for (const measurement of unknown) {
        if (reported.has(measurement)) continue;
        reported.add(measurement);
        // Only a name of this shape is recorded: it is the third party's text.
        await recordEvent({
          level: "warn",
          code: "infra.unknown_measurement",
          subjectType: connectionSubject.type,
          subjectId: connectionSubject.id,
          data: MEASUREMENT_NAME.test(measurement) ? { measurement } : {},
        });
      }
      unknown.clear();
      // The connection changed or went while the day was read: the pass has no connection to report on.
      if (!(await storeDay(workspaceId, day, rows))) return { days };
      days++;
    }
  } catch (error) {
    const code = error instanceof RailwayError ? error.code : "internal";
    if (!(error instanceof RailwayError)) console.error(`The Railway sync failed: ${safeErrorCode(error)}`);
    await markFailed(workspaceId, code);
    return { days, failed: code };
  }
  await getDb().update(infConnection).set({ status: "ready", lastErrorCode: null, updatedAt: new Date() }).where(eq(infConnection.workspaceId, workspaceId));
  return { days };
}
