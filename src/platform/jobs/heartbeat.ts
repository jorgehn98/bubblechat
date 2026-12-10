import { sql } from "drizzle-orm";

import { getDb, type Executor } from "@/platform/db/client";
import { withinHealthDeadline } from "@/platform/db/deadline";
import { safeErrorCode } from "@/platform/db/errors";

import { pltWorkerHeartbeat } from "./schema";

export type WorkerHealth = "ok" | "stale" | "fail";

/** Marks the worker as alive now. */
export async function beat(db: Executor): Promise<void> {
  await db
    .insert(pltWorkerHeartbeat)
    .values({ id: 1, beatAt: sql`now()` })
    .onConflictDoUpdate({ target: pltWorkerHeartbeat.id, set: { beatAt: sql`now()` } });
}

/**
 * `ok` if the heartbeat is younger than 3 minutes (it runs every minute),
 * `stale` if it is older or missing, `fail` if the database cannot be read within the health deadline.
 * Compared with the database clock so app and database clocks cannot disagree.
 */
export async function workerHealth(db: Executor = getDb()): Promise<WorkerHealth> {
  try {
    const [row] = await withinHealthDeadline(
      db.select({ fresh: sql<boolean>`${pltWorkerHeartbeat.beatAt} > now() - interval '3 minutes'` }).from(pltWorkerHeartbeat),
    );
    return row?.fresh ? "ok" : "stale";
  } catch (error) {
    console.error(`Worker health check failed: ${safeErrorCode(error)}`);
    return "fail";
  }
}