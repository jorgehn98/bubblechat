import { and, eq, sql } from "drizzle-orm";

import { getDb } from "@/platform/db";
import { hasLiveJob, type JobOptions } from "@/platform/jobs";

import { ledLeads } from "../schema";
import { deliverLeadJob, markFailed, queueDelivery } from "./delivery";

export const requeueStuckJob = {
  name: "leads.requeue-stuck",
  options: { cron: "50 * * * *", retryLimit: 0, expireInSeconds: 600 },
} as const satisfies { name: string; options: JobOptions };

/** Longer than the longest wait between two attempts (80 minutes, LED-D8). */
const STUCK_AFTER_HOURS = 3;

/**
 * The `leads.requeue-stuck` job (LED-D24): a pending lead with no sign of life for STUCK_AFTER_HOURS and no job in the
 * queue has lost its delivery (the process died before queueing it, or during its last attempt). It is queued again
 * with the attempts it has left, and fails as `stuck`, which can be resent, when it has none. The queue is asked, and not
 * only the dates: a delivery that waits for a worker that was stopped, or a lead just resent, is old and still has its job.
 */
export async function requeueStuck(): Promise<{ requeued: number; failed: number }> {
  const stuck = await getDb()
    .select({ id: ledLeads.id, botId: ledLeads.botId, clientId: ledLeads.clientId, revision: ledLeads.revision, attempts: ledLeads.attempts })
    .from(ledLeads)
    .where(and(eq(ledLeads.delivery, "pending"), sql`greatest(${ledLeads.updatedAt}, ${ledLeads.lastAttemptAt}) < now() - make_interval(hours => ${STUCK_AFTER_HOURS})`));

  let requeued = 0;
  let failed = 0;
  for (const lead of stuck) {
    if (await hasLiveJob(deliverLeadJob.name, lead.id)) continue;
    if (lead.attempts > deliverLeadJob.options.retryLimit) {
      if (await markFailed(lead, "stuck", lead.attempts)) failed += 1;
    } else if (await queueDelivery(lead, lead.attempts)) requeued += 1;
    else failed += 1;
  }
  // Counts only; the job has nowhere else to say it.
  if (requeued > 0 || failed > 0) console.warn(`Leads sweep: requeued=${requeued} failed=${failed}`);
  return { requeued, failed };
}
