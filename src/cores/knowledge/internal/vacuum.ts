import { sql } from "drizzle-orm";

import { getDb, safeErrorCode, type Executor } from "@/platform/db";
import { record } from "@/platform/events";
import { sendJob, type JobOptions } from "@/platform/jobs";

/** How long after a deletion the vacuum runs: what is deleted meanwhile shares it. */
const VACUUM_DELAY_SECONDS = 300;

export const vacuumChunksJob = {
  name: "knowledge.vacuum-chunks",
  // `stately` with one key: one waiting and one running at most. No retries: autovacuum is the backstop.
  options: { policy: "stately", retryLimit: 0, expireInSeconds: 3600 },
} as const satisfies { name: string; options: JobOptions };

/** Call it after a commit that deleted chunks. A send that fails is logged and nothing else. */
export async function queueVacuum(): Promise<void> {
  try {
    // No job back means one is already waiting: it starts after this commit, so it covers it.
    await sendJob(vacuumChunksJob.name, {}, { singletonKey: "kno_chunks", startAfterSeconds: VACUUM_DELAY_SECONDS });
  } catch (error) {
    console.error(`Knowledge vacuum could not be queued: ${safeErrorCode(error)}`);
  }
}

/**
 * The `knowledge.vacuum-chunks` job (KNO-D1): removes the entries of deleted chunks from the HNSW graph, which
 * spoil the vector search until then. VACUUM cannot run in a transaction, and for a role that may not run it
 * it only warns and skips, so the permission is asked first and its lack recorded.
 */
export async function vacuumChunks(db: Executor = getDb()): Promise<{ vacuumed: boolean }> {
  // The two ways Postgres allows it: MAINTAIN on the table (its owner has it) or owning the database.
  const [row] = await db.execute<{ allowed: boolean }>(sql`
    select has_table_privilege('kno_chunks', 'MAINTAIN') or pg_has_role(datdba, 'USAGE') as allowed
    from pg_database where datname = current_database()`);
  if (!row?.allowed) {
    await record({ level: "warn", code: "knowledge.vacuum_skipped", data: { errorCode: "not_permitted" } });
    return { vacuumed: false };
  }
  // Index cleanup forced: by default a vacuum skips the indexes when the table has very few dead rows, and few
  // for the whole table can be most of the chunks of one bot.
  await db.execute(sql`vacuum (analyze, index_cleanup on) kno_chunks`);
  return { vacuumed: true };
}