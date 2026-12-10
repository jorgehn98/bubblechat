import { sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db";
import type { JobOptions } from "@/platform/jobs";

import { sendExtract } from "./extraction";
import { INGEST_ATTEMPTS, markFailed, sendIngest } from "./ingest";
import { STUCK_AFTER_MINUTES } from "./limits";

export const requeueStuckJob = {
  name: "knowledge.requeue-stuck",
  options: { cron: "40 * * * *", retryLimit: 0, expireInSeconds: 600 },
} as const satisfies { name: string; options: JobOptions };

/**
 * The `knowledge.requeue-stuck` job (KNO-D11): a document `queued` or `processing` with no attempt started for
 * STUCK_AFTER_MINUTES has lost its job. Its extraction or ingest is queued again while it has attempts left and it
 * fails when it has none: as `stuck`, or as `extraction_failed` for a file that was never read, which only a new upload fixes. One statement takes the rows and bumps `updated_at`, skipping locked ones, so two
 * sweeps never take the same row; the jobs are sent after it commits.
 */
export async function requeueStuck(db: Db = getDb()): Promise<{ requeued: number; failed: number }> {
  const stuck = await db.execute<{ id: string; status: string; ingest_attempts: number }>(sql`
    with stuck as (
      select id from kno_documents
      where status in ('queued', 'processing') and updated_at < now() - make_interval(mins => ${STUCK_AFTER_MINUTES})
      for update skip locked
    )
    update kno_documents set updated_at = now() from stuck where kno_documents.id = stuck.id
    returning kno_documents.id, kno_documents.status, kno_documents.ingest_attempts`);

  let requeued = 0;
  let failed = 0;
  for (const document of stuck) {
    if (document.ingest_attempts < INGEST_ATTEMPTS) {
      if (await (document.status === "queued" ? sendExtract(document.id) : sendIngest(document.id))) requeued += 1;
    } else if (await markFailed(db, document.id, document.status === "queued" ? "extraction_failed" : "stuck")) {
      failed += 1;
    }
  }
  // Counts only; the job has nowhere else to say it.
  if (requeued > 0 || failed > 0) console.warn(`Knowledge sweep: requeued=${requeued} failed=${failed}`);
  return { requeued, failed };
}
