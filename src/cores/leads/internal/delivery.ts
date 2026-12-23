import { and, eq, lt, sql } from "drizzle-orm";

import { brandFor } from "@/cores/appearances";
import { botName } from "@/cores/bots";
import { internalHosts } from "@/cores/instance";
import { getDb, safeErrorCode } from "@/platform/db";
import { isUuid } from "@/platform/domain";
import { record as recordEvent, type IdRecord } from "@/platform/events";
import { sendJob, type JobMeta, type JobOptions } from "@/platform/jobs";
import { reportedMinutes } from "@/platform/outbound";

import { ledForms, ledLeads } from "../schema";
import { shapeBody, type WebhookBody } from "./body";
import { SLOW_DELIVERY_MS, sendWebhook } from "./send";

export const deliverLeadJob = {
  name: "leads.deliver",
  // pg-boss waits retryDelay * 2^n seconds, n = 0..5, times a random factor between 1 and 2: 75 s gives
  // 79 to 158 minutes over the six retries, about two hours on average (LED-D8).
  // `stately`: one job per state per singletonKey, so a visitor's corrections while a delivery is
  // queued merge into it (that job always sends the current revision). One waiting to retry is a
  // different state, so a correction then queues its own job, which delivers first and leaves the
  // retry nothing to do (LED-D8). expireInSeconds is six times the 10 s deadline of a call.
  // localConcurrency: a slow webhook of one client holds one worker, not every client's deliveries.
  options: { retryLimit: 6, retryDelay: 75, retryBackoff: true, expireInSeconds: 60, policy: "stately", localConcurrency: 4 },
} as const satisfies { name: string; options: JobOptions };

/** The visitor corrects the data within this long and only the last version is sent. */
const DELIVERY_DELAY_SECONDS = 60;

/** Thrown to make pg-boss retry: the message is the code alone, which is all the job's log and output keep. */
class DeliveryError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "DeliveryError";
  }
}

interface LeadRef {
  id: string;
  botId: string;
  clientId: string;
  revision: number;
}

/** An event is a record of what happened: failing to write it must never fail, or retry, a delivery. */
async function noteEvent(event: Parameters<typeof recordEvent>[0]): Promise<void> {
  try {
    await recordEvent(event);
  } catch (error) {
    console.error(`Could not record event ${event.code}: ${safeErrorCode(error)}`);
  }
}

/** Ends a lead's delivery for good, unless a newer revision has taken over, and records why. False if there was nothing to end. */
export async function markFailed(lead: LeadRef, code: string, attempts: number): Promise<boolean> {
  const failed = await getDb()
    .update(ledLeads)
    .set({ delivery: "failed", lastErrorCode: code })
    .where(and(eq(ledLeads.id, lead.id), eq(ledLeads.revision, lead.revision), eq(ledLeads.delivery, "pending")))
    .returning({ id: ledLeads.id });
  if (failed.length === 0) return false;
  await noteEvent({
    level: "error",
    code: "leads.delivery_failed",
    clientId: lead.clientId,
    subjectType: "lead",
    subjectId: lead.id,
    data: { botId: lead.botId, code, attempts },
  });
  return true;
}

/**
 * Queues the delivery of a revision. Outside the lead's transaction, so a queue failure cannot
 * undo the lead: it ends `failed` with `enqueue_failed` instead of staying `pending` forever.
 * A null answer means a job for this lead is already queued or waiting to retry, and it will send
 * the current revision, so nothing else is needed. False only when the queue failed.
 * `spent` is the attempts this revision already made, which its new job does not get again (LED-D24).
 */
export async function queueDelivery(lead: LeadRef, spent = 0): Promise<boolean> {
  try {
    await sendJob(deliverLeadJob.name, { leadId: lead.id }, {
      singletonKey: lead.id,
      startAfterSeconds: DELIVERY_DELAY_SECONDS,
      retryLimit: deliverLeadJob.options.retryLimit - spent,
    });
    return true;
  } catch (error) {
    console.error(`Lead ${lead.id} could not be queued for delivery: ${safeErrorCode(error)}`);
    await markFailed(lead, "enqueue_failed", spent);
    return false;
  }
}

/**
 * The `leads.deliver` job: sends the lead's current revision to its bot's webhook. At least once:
 * a retry or another job for a revision that was already delivered does nothing. The queue keeps one
 * job per lead per state: corrections made while one is queued merge into it, and one made while a
 * delivery runs or waits to retry queues another, which sends the new revision and leaves the other
 * nothing to do. The `Idempotency-Key` still covers a crash between the send and the write that records it.
 *
 * 2xx marks it delivered. A 408, 429, 5xx, timeout or network error throws so pg-boss retries; on
 * the last attempt (`retryCount` has reached `retryLimit`), or on any other failure, the lead ends
 * `failed` and the job completes without a retry.
 */
export async function deliverLead(data: IdRecord, meta: JobMeta): Promise<void> {
  const { leadId } = data;
  if (typeof leadId !== "string" || !isUuid(leadId)) return;
  try {
    await work(leadId, meta);
  } catch (error) {
    // A DeliveryError is the retry asked for, and only thrown before the last attempt.
    if (error instanceof DeliveryError || meta.retryCount < meta.retryLimit) throw error;
    // Anything else on the last attempt (a database error, say) would leave the lead pending for good
    // with no event: close it. If even that fails, the original error is the one pg-boss records.
    console.error(`Lead ${leadId} delivery failed on its last attempt: ${safeErrorCode(error)}`);
    const [lead] = await getDb()
      .select({ id: ledLeads.id, botId: ledLeads.botId, clientId: ledLeads.clientId, revision: ledLeads.revision, attempts: ledLeads.attempts })
      .from(ledLeads)
      .where(and(eq(ledLeads.id, leadId), eq(ledLeads.delivery, "pending")))
      .catch(() => []);
    if (!lead) throw error;
    await markFailed(lead, "internal_error", lead.attempts);
  }
}

async function work(leadId: string, meta: JobMeta): Promise<void> {
  const db = getDb();

  // Only a pending lead with something undelivered is worked. The attempt is counted, and dated, before
  // any I/O: `last_attempt_at` is when this job last worked the lead (LED-D10), not only when a request went out.
  const [lead] = await db
    .update(ledLeads)
    .set({ attempts: sql`${ledLeads.attempts} + 1`, lastAttemptAt: sql`now()` })
    .where(and(eq(ledLeads.id, leadId), eq(ledLeads.delivery, "pending"), lt(ledLeads.deliveredRevision, ledLeads.revision)))
    .returning({
      id: ledLeads.id,
      botId: ledLeads.botId,
      clientId: ledLeads.clientId,
      conversationId: ledLeads.conversationId,
      appearanceId: ledLeads.appearanceId,
      language: ledLeads.language,
      data: ledLeads.data,
      revision: ledLeads.revision,
      deliveredRevision: ledLeads.deliveredRevision,
      attempts: ledLeads.attempts,
      test: ledLeads.test,
      createdAt: ledLeads.createdAt,
      updatedAt: ledLeads.updatedAt,
    });
  if (!lead) return;

  const [form] = await db
    .select({ url: ledForms.webhookUrl, enabled: ledForms.webhookEnabled, headers: ledForms.headers, format: ledForms.webhookFormat })
    .from(ledForms)
    .where(eq(ledForms.botId, lead.botId));
  // The admin turned the webhook off or cleared it after the lead was queued: nothing is sent.
  if (!form?.enabled || !form.url) return void (await markFailed(lead, "webhook_disabled", lead.attempts));

  const [name, brand, hosts] = await Promise.all([
    botName(lead.botId),
    brandFor(lead.appearanceId, lead.language),
    internalHosts(),
  ]);
  const body: WebhookBody = {
    // A lead nobody has received yet is new to the receiver, whatever its revision.
    event: lead.deliveredRevision === 0 ? "lead.created" : "lead.updated",
    // Only a contact of a test conversation carries the key (LED-D22): a visitor's body stays as it always was.
    ...(lead.test ? { test: true as const } : {}),
    lead: {
      id: lead.id,
      revision: lead.revision,
      createdAt: lead.createdAt.toISOString(),
      updatedAt: lead.updatedAt.toISOString(),
      language: lead.language,
      fields: lead.data,
    },
    bot: { id: lead.botId, name: name ?? "" },
    brand: { appearanceId: lead.appearanceId, name: brand?.brandName ?? "" },
    conversationId: lead.conversationId,
  };
  const result = await sendWebhook({
    botId: lead.botId,
    url: form.url,
    headers: form.headers,
    idempotencyKey: `${lead.id}:${lead.revision}`,
    body: shapeBody(body, form.format),
    internalHosts: hosts,
  });

  // The outcome is written first: the event is a note about it and must not be able to undo it.
  const slow = () =>
    result.durationMs > SLOW_DELIVERY_MS
      ? noteEvent({
          level: "warn",
          code: "leads.delivery_slow",
          clientId: lead.clientId,
          subjectType: "lead",
          subjectId: lead.id,
          data: { botId: lead.botId, durationMs: result.durationMs },
        })
      : undefined;

  if (result.ok) {
    // What the delivery sets is only its own revision. A correction that landed while it was in
    // flight has already put the lead in the state it needs (pending with its own job, or none if the
    // webhook went off), and `else delivery` leaves that alone.
    await db
      .update(ledLeads)
      .set({
        delivery: sql`case when ${ledLeads.revision} = ${lead.revision} then 'delivered' else ${ledLeads.delivery} end`,
        deliveredRevision: lead.revision,
        deliveredAt: sql`now()`,
        // The first minutes reported stay: a correction, or a resend, of the same contact does not count again (LED-D23).
        timeSavedMinutes: sql`coalesce(${ledLeads.timeSavedMinutes}, ${reportedMinutes(result.timeSaved)}::integer)`,
        // The error of a newer revision (an enqueue that failed, say) is not this delivery's to clear.
        lastErrorCode: sql`case when ${ledLeads.revision} = ${lead.revision} then null else ${ledLeads.lastErrorCode} end`,
      })
      .where(and(eq(ledLeads.id, lead.id), lt(ledLeads.deliveredRevision, lead.revision)));
    await slow();
    return;
  }
  if (result.retry && meta.retryCount < meta.retryLimit) {
    // Only for the revision that failed: a newer one has a job of its own and an error of its own.
    await db
      .update(ledLeads)
      .set({ lastErrorCode: result.code })
      .where(and(eq(ledLeads.id, lead.id), eq(ledLeads.revision, lead.revision), eq(ledLeads.delivery, "pending")));
    await slow();
    throw new DeliveryError(result.code);
  }
  await markFailed(lead, result.code, lead.attempts);
  await slow();
}
