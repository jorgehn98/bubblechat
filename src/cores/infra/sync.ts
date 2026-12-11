import { and, eq, sql } from "drizzle-orm";
import { TransactionRollbackError } from "drizzle-orm/errors";

import { record as recordEvent } from "@/platform/events";
import { getDb, safeErrorCode, type Executor } from "@/platform/db";
import type { JobOptions } from "@/platform/jobs";

import { addServices, CONNECTION_ID, connectionSubject, openConnection, openProjectTokens, projectTokenSubject } from "./internal/common";
import { addDays, dayOf, firstOfPreviousMonth } from "./internal/days";
import { MAX_QUANTITY, OTHER_MEASUREMENT } from "./internal/measurements";
import { railwayApi, RailwayError, type RailwayApi, type Sleep, type UsageOf, type UsageRow } from "./internal/railway";
import { infConnection, infProjectTokens, infUsageDaily } from "./schema";

export const syncJob = {
  name: "infra.sync",
  // Hourly at :20. `stately`: a run queued or running swallows the next send (the cron's or the panel's), so passes
  // never pile up. No retries: the next hour takes up where this one stopped. A pass is at most 62 requests for the
  // workspace, or 62 for each project token (INF-D10).
  options: { cron: "20 * * * *", policy: "stately", retryLimit: 0, expireInSeconds: 3600 },
} as const satisfies { name: string; options: JobOptions };

/** The most days a pass asks for: the previous month and this one are at most 62, and Railway keeps 90. */
const MAX_DAYS = 62;

/** The most `infra.unknown_measurement` events one pass records, and the most measurements a connection or a token remembers having told. */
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
  /** Absent when the pass reached today or there was nothing to do. With project tokens, the code of the first that failed. */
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

type DayRows = ReturnType<typeof rowsOfDay>;
type Status = "ready" | "failed";

/** What one pass reads and where it writes it: the workspace connection, or one project token (INF-D10). */
interface Target {
  of: UsageOf;
  syncedThrough: string | null;
  subject: { type: string; id: string };
  /**
   * Rewrites one day. False if the target is gone or changed while the day was read: then nothing is written.
   * `resumedAt` is set by a pass that left days it can no longer read: the coverage starts again there.
   */
  store(day: string, rows: DayRows, resumedAt: string | null): Promise<boolean>;
  /** Adds an unknown measurement to the told ones in one update; false if it was told already or the list is full. */
  claim(tx: Executor, key: string): Promise<boolean>;
  /** Marks the target failed with the code. Its status before, or undefined if it is gone. */
  mark(tx: Executor, code: string): Promise<Status | undefined>;
  succeed(): Promise<void>;
}

// `least` and `greatest` ignore a null: the first day stored sets both. The coverage has no holes (INF-D8).
const coverage = (table: typeof infConnection | typeof infProjectTokens, day: string, resumedAt: string | null) => ({
  syncedFrom: sql`greatest(least(${table.syncedFrom}, ${day}::date), ${resumedAt}::date)`,
  syncedThrough: sql`greatest(${table.syncedThrough}, ${day}::date)`,
  lastSyncAt: new Date(),
});

function workspaceTarget(workspaceId: string, syncedThrough: string | null): Target {
  return {
    of: { workspaceId },
    syncedThrough,
    subject: connectionSubject,
    store: (day, rows, resumedAt) =>
      getDb().transaction(async (tx) => {
        // The lock orders two passes at once: the second rewrites the day after the first.
        const [current] = await tx.select({ workspaceId: infConnection.workspaceId }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID)).for("update");
        if (current?.workspaceId !== workspaceId) return false;
        await tx.delete(infUsageDaily).where(eq(infUsageDaily.day, day));
        if (rows.length > 0) await tx.insert(infUsageDaily).values(rows);
        await tx.update(infConnection).set(coverage(infConnection, day, resumedAt)).where(eq(infConnection.id, CONNECTION_ID));
        return true;
      }),
    async claim(tx, key) {
      const claimed = await tx
        .update(infConnection)
        .set({ reportedMeasurements: sql`array_append(${infConnection.reportedMeasurements}, ${key})` })
        .where(
          sql`${infConnection.id} = ${CONNECTION_ID} and ${infConnection.workspaceId} = ${workspaceId}
            and not (${key} = any(${infConnection.reportedMeasurements})) and cardinality(${infConnection.reportedMeasurements}) < ${MAX_REPORTED}`,
        )
        .returning({ id: infConnection.id });
      return claimed.length > 0;
    },
    async mark(tx, code) {
      const [current] = await tx.select({ workspaceId: infConnection.workspaceId, status: infConnection.status }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID)).for("update");
      if (current?.workspaceId !== workspaceId) return undefined;
      await tx.update(infConnection).set({ status: "failed", lastErrorCode: code, updatedAt: new Date() }).where(eq(infConnection.id, CONNECTION_ID));
      return current.status;
    },
    async succeed() {
      await getDb().update(infConnection).set({ status: "ready", lastErrorCode: null, updatedAt: new Date() }).where(eq(infConnection.workspaceId, workspaceId));
    },
  };
}

function projectTarget(projectId: string, syncedThrough: string | null): Target {
  const row = eq(infProjectTokens.projectId, projectId);
  return {
    of: { projectId },
    syncedThrough,
    subject: projectTokenSubject(projectId),
    async store(day, rows, resumedAt) {
      // Only this project's rows, of the day: what the other tokens stored is theirs.
      const own = rows.filter((usage) => usage.projectId === projectId);
      const stored = await getDb().transaction(async (tx) => {
        const [current] = await tx.select({ projectId: infProjectTokens.projectId }).from(infProjectTokens).where(row).for("update");
        if (!current) return false;
        await tx.delete(infUsageDaily).where(and(eq(infUsageDaily.day, day), eq(infUsageDaily.projectId, projectId)));
        if (own.length > 0) await tx.insert(infUsageDaily).values(own);
        await tx.update(infProjectTokens).set(coverage(infProjectTokens, day, resumedAt)).where(row);
        return true;
      });
      // A service the cache lacks (the project could not be read, or the service is new) becomes linkable by its id.
      // After the commit, not inside: adding a token locks the cache rows before the token's, this the other way round.
      if (stored) await addServices(getDb(), projectId, own.map((usage) => usage.serviceId));
      return stored;
    },
    async claim(tx, key) {
      // Told once across every token: all their rows are locked in one order, so two passes at once check one after the
      // other, and the second sees the first's claim.
      await tx.select({ projectId: infProjectTokens.projectId }).from(infProjectTokens).orderBy(infProjectTokens.projectId).for("update");
      const claimed = await tx
        .update(infProjectTokens)
        .set({ reportedMeasurements: sql`array_append(${infProjectTokens.reportedMeasurements}, ${key})` })
        .where(
          sql`${infProjectTokens.projectId} = ${projectId} and cardinality(${infProjectTokens.reportedMeasurements}) < ${MAX_REPORTED}
            and not exists (select 1 from inf_project_tokens told where ${key} = any(told.reported_measurements))`,
        )
        .returning({ projectId: infProjectTokens.projectId });
      return claimed.length > 0;
    },
    async mark(tx, code) {
      const [current] = await tx.select({ status: infProjectTokens.status }).from(infProjectTokens).where(row).for("update");
      if (!current) return undefined;
      await tx.update(infProjectTokens).set({ status: "failed", lastErrorCode: code, updatedAt: new Date() }).where(row);
      return current.status;
    },
    async succeed() {
      await getDb().update(infProjectTokens).set({ status: "ready", lastErrorCode: null, updatedAt: new Date() }).where(row);
    },
  };
}

/**
 * Tells of an unknown measurement with `infra.unknown_measurement`, once: the target's claim is one update that adds it
 * to a list (up to 50) only if it is not there, so two passes at once tell it once. Every measurement of odd shape
 * shares one key and one event (INF-D3). True if the event was recorded.
 */
async function reportUnknown(target: Target, key: string): Promise<boolean> {
  // One transaction: if the event cannot be written, the measurement is not left marked as told.
  return getDb().transaction(async (tx) => {
    if (!(await target.claim(tx, key))) return false;
    const recorded = await recordEvent(
      {
        level: "warn",
        code: "infra.unknown_measurement",
        subjectType: target.subject.type,
        subjectId: target.subject.id,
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

/** Marks the target failed with the code, and records `infra.sync_failed` only if it was not failed already. Never throws. */
async function markFailed(target: Target, code: string): Promise<void> {
  try {
    await getDb().transaction(async (tx) => {
      const before = await target.mark(tx, code);
      if (before === "ready") {
        await recordEvent({ level: "warn", code: "infra.sync_failed", subjectType: target.subject.type, subjectId: target.subject.id, data: { code } }, tx);
      }
    });
  } catch (error) {
    console.error(`Could not record the failure of the Railway sync: ${safeErrorCode(error)}`);
  }
}

/** The unknown measurements a whole pass has seen and told, across its targets. */
interface Told {
  seen: Set<string>;
  events: number;
}

/** One target's days, from the day before the last one synced (or the first of the previous month) to today, at most 62. */
async function passOver(api: RailwayApi, target: Target, today: string, told: Told): Promise<SyncResult> {
  const earliest = addDays(today, -(MAX_DAYS - 1));
  const first = target.syncedThrough === null ? firstOfPreviousMonth(today) : addDays(target.syncedThrough, -1);
  // The last day stored is older than anything this pass may ask for: what lies between is lost.
  const resumedAt = target.syncedThrough !== null && target.syncedThrough < earliest ? earliest : null;
  let days = 0;
  try {
    for (let day = first < earliest ? earliest : first; day <= today; day = addDays(day, 1)) {
      const usage = await api.usage(day, target.of);
      const rows = rowsOfDay(day, usage.rows);
      for (const key of usage.unknown) {
        if (told.seen.has(key) || told.events >= MAX_UNKNOWN_EVENTS) continue;
        told.seen.add(key);
        if (await reportUnknown(target, key)) told.events++;
      }
      // The target changed or went while the day was read: the pass has nothing to report on.
      if (!(await target.store(day, rows, resumedAt))) return { days };
      days++;
    }
    await target.succeed();
  } catch (error) {
    const code = error instanceof RailwayError ? error.code : "internal";
    if (!(error instanceof RailwayError)) console.error(`The Railway sync failed: ${safeErrorCode(error)}`);
    await markFailed(target, code);
    return { days, failed: code };
  }
  return { days };
}

/**
 * The job `infra.sync`, and what the CLI calls (it starts no queue): asks Railway for the usage of each UTC
 * day from the day before the last one synced to today, or from the first day of the previous month if none, at most
 * 62 requests, and rewrites each day in its own transaction. The day before is asked again because Railway may complete a
 * day after it ended (INF-D6). With project tokens instead of a connection, each token does the same for its own
 * project, one after the other, and one that fails does not stop the rest (INF-D10). Without either it does nothing.
 *
 * A failure keeps what was stored, leaves the connection (or the token) `failed` with its code and records
 * `infra.sync_failed` once until a pass succeeds; the next pass starts again from the last good day. A measurement that
 * was not asked for is ignored and told once with `infra.unknown_measurement` (INF-D3). Never throws for what Railway or
 * the database does: the result says it (`failed`), and if even the connection cannot be read that is `internal`.
 */
export async function syncRailway(options: SyncOptions = {}): Promise<SyncResult> {
  let connection;
  let tokens;
  try {
    connection = await openConnection();
    tokens = connection === undefined ? await openProjectTokens() : [];
  } catch (error) {
    console.error(`The Railway sync could not read its connection: ${safeErrorCode(error)}`);
    return { days: 0, failed: "internal" };
  }
  const today = dayOf((options.now ?? (() => new Date()))());
  const told: Told = { seen: new Set(), events: 0 };
  const apiOptions = options.sleep ? { sleep: options.sleep } : {};

  if (connection !== undefined) {
    const target = workspaceTarget(connection.workspaceId, connection.syncedThrough);
    if (connection.token === null) {
      await markFailed(target, "token_unreadable");
      return { days: 0, failed: "token_unreadable" };
    }
    return passOver(railwayApi({ workspaceToken: connection.token }, apiOptions), target, today, told);
  }

  let days = 0;
  let failed: string | undefined;
  for (const token of tokens) {
    const target = projectTarget(token.projectId, token.syncedThrough);
    let result: SyncResult;
    if (token.token === null) {
      await markFailed(target, "token_unreadable");
      result = { days: 0, failed: "token_unreadable" };
    } else {
      result = await passOver(railwayApi({ projectToken: token.token }, apiOptions), target, today, told);
    }
    days += result.days;
    failed ??= result.failed;
  }
  return failed === undefined ? { days } : { days, failed };
}
