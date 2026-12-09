import { and, eq, lt, sql } from "drizzle-orm";

import { brandFor } from "@/cores/appearances";
import { getBot } from "@/cores/bots";
import { internalHosts } from "@/cores/instance";
import { getDb, safeErrorCode } from "@/platform/db";
import { isUuid, type Scope } from "@/platform/domain";
import { record as recordEvent, type IdRecord } from "@/platform/events";
import { sendJob, type JobOptions } from "@/platform/jobs";

import { ledForms, ledLeads } from "../schema";
import { SLOW_DELIVERY_MS, sendWebhook, type WebhookBody } from "./send";

export const deliverLeadJob = {
  name: "leads.deliver",
  // pg-boss waits retryDelay * 2^n seconds, n = 0..5, times a random factor between 1 and 2: 75 s gives
  // 79 to 158 minutes over the six retries, about two hours on average (LED-D8).
  options: { retryLimit: 6, retryDelay: 75, retryBackoff: true, expireInSeconds: 60 },
} as const satisfies { name: string; options: JobOptions };

/** The first run plus its retries: the job knows its place in them by the attempts it records. */
export const MAX_ATTEMPTS = deliverLeadJob.options.retryLimit + 1;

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

/** Ends a lead's delivery for good, unless a newer revision has taken over, and records why. */
async function markFailed(lead: LeadRef, code: string, attempts: number): Promise<void> {
  const failed = await getDb()
    .update(ledLeads)
    .set({ delivery: "failed", lastErrorCode: code })
    .where(and(eq(ledLeads.id, lead.id), eq(ledLeads.revision, lead.revision), eq(ledLeads.delivery, "pending")))
    .returning({ id: ledLeads.id });
  if (failed.length === 0) return;
  await recordEvent({
    level: "error",
    code: "leads.delivery_failed",
    clientId: lead.clientId,
    subjectType: "lead",
    subjectId: lead.id,
    data: { botId: lead.botId, code, attempts },
  });
}

/**
 * Queues the delivery of a revision. Outside the lead's transaction, so a queue failure cannot
 * undo the lead: it ends `failed` with `enqueue_failed` instead of staying `pending` forever.
 */
export async function queueDelivery(lead: LeadRef): Promise<void> {
  try {
    await sendJob(deliverLeadJob.name, { leadId: lead.id }, { singletonKey: lead.id, startAfterSeconds: DELIVERY_DELAY_SECONDS });
  } catch (error) {
    console.error(`Lead ${lead.id} could not be queued for delivery: ${safeErrorCode(error)}`);
    await markFailed(lead, "enqueue_failed", 0);
  }
}

// A job has no session. The lead's own client is the narrowest scope that can read its bot's name.
const scopeOf = (clientId: string): Scope => ({ kind: "client", userId: "system:leads", clientId });

/**
 * The `leads.deliver` job: sends the lead's current revision to its bot's webhook. At least once:
 * a retry or a second job for a revision that was already delivered does nothing, but one that
 * overlaps another in flight may send the same `Idempotency-Key` twice.
 *
 * 2xx marks it delivered. A 408, 429, 5xx, timeout or network error throws so pg-boss retries (the
 * handler only receives the payload, so the attempt count lives in the lead); once the attempts are
 * spent, or on any other failure, the lead ends `failed` and the job completes without a retry.
 */
export async function deliverLead(data: IdRecord): Promise<void> {
  const { leadId } = data;
  if (typeof leadId !== "string" || !isUuid(leadId)) return;
  const db = getDb();

  // Only a pending lead with something undelivered is worked, and the attempt is counted before any I/O.
  const [lead] = await db
    .update(ledLeads)
    .set({ attempts: sql`${ledLeads.attempts} + 1` })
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
      createdAt: ledLeads.createdAt,
      updatedAt: ledLeads.updatedAt,
    });
  if (!lead) return;

  const [form] = await db
    .select({ url: ledForms.webhookUrl, enabled: ledForms.webhookEnabled, headers: ledForms.headers })
    .from(ledForms)
    .where(eq(ledForms.botId, lead.botId));
  // The admin turned the webhook off or cleared it after the lead was queued: nothing is sent.
  if (!form?.enabled || !form.url) return markFailed(lead, "webhook_disabled", lead.attempts);

  const [bot, brand, hosts] = await Promise.all([
    getBot(scopeOf(lead.clientId), lead.botId),
    brandFor(lead.appearanceId, lead.language),
    internalHosts(),
  ]);
  const body: WebhookBody = {
    // A lead nobody has received yet is new to the receiver, whatever its revision.
    event: lead.deliveredRevision === 0 ? "lead.created" : "lead.updated",
    lead: {
      id: lead.id,
      revision: lead.revision,
      createdAt: lead.createdAt.toISOString(),
      updatedAt: lead.updatedAt.toISOString(),
      language: lead.language,
      fields: lead.data,
    },
    bot: { id: lead.botId, name: bot?.name ?? "" },
    brand: { appearanceId: lead.appearanceId, name: brand?.brandName ?? "" },
    conversationId: lead.conversationId,
  };
  const result = await sendWebhook({
    botId: lead.botId,
    url: form.url,
    headers: form.headers,
    idempotencyKey: `${lead.id}:${lead.revision}`,
    body,
    internalHosts: hosts,
  });

  if (result.durationMs > SLOW_DELIVERY_MS) {
    await recordEvent({
      level: "warn",
      code: "leads.delivery_slow",
      clientId: lead.clientId,
      subjectType: "lead",
      subjectId: lead.id,
      data: { botId: lead.botId, durationMs: result.durationMs },
    });
  }

  if (result.ok) {
    // A visitor correction that landed while this was in flight leaves the lead pending for its own job.
    await db
      .update(ledLeads)
      .set({
        delivery: sql`case when ${ledLeads.revision} = ${lead.revision} then 'delivered' else 'pending' end`,
        deliveredRevision: lead.revision,
        lastErrorCode: null,
      })
      .where(and(eq(ledLeads.id, lead.id), lt(ledLeads.deliveredRevision, lead.revision)));
    return;
  }
  if (result.retry && lead.attempts < MAX_ATTEMPTS) {
    await db.update(ledLeads).set({ lastErrorCode: result.code }).where(eq(ledLeads.id, lead.id));
    throw new DeliveryError(result.code);
  }
  await markFailed(lead, result.code, lead.attempts);
}
