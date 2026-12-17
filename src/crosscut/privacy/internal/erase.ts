import { exportConversations as exportAnalyses, forgetConversations as forgetAnalyses } from "@/cores/analytics";
import { erasePerson as eraseConversations, exportPerson as exportConversations } from "@/cores/conversations";
import { deliverLeadJob, erasePerson as eraseLeads, exportPerson as exportLeads, findByConversations, type ErasedLead } from "@/cores/leads";
import { forgetConversations } from "@/cores/models";
import { assertAdmin, parseInput, type Scope } from "@/platform/domain";

import { auditSubjects } from "./audit";
import { externalReport, type DeliveredLead, type ExternalToolCall, type PossiblyDeliveredLead } from "./external";
import { subjectIdsSchema, type SubjectIds } from "./ids";

/** What an erasure did and what it could not do. */
export interface ErasureReport {
  erased: { leads: number; conversations: number };
  outside: {
    /** Leads the webhook had accepted: the receiver keeps them. */
    deliveredLeads: DeliveredLead[];
    /**
     * Leads whose delivery was in flight when they were deleted: a request may have left before the lead
     * went and the receiver may have it, though the app never saw the answer (PRV-D5).
     */
    possiblyDeliveredLeads: PossiblyDeliveredLead[];
    /** Calls to tools outside the app (webhooks, MCP servers): what was sent stays there. */
    externalToolCalls: ExternalToolCall[];
    /** The model providers received the text of the messages; their retention is theirs (`data_collection: "deny"` by default, `zdr` optional). */
    providers: true;
    /**
     * True when any of the conversations had been analysed: the provider of the analytics model received its
     * transcript, with `data_collection: "deny"`, and keeps what its own policy says (PRV-D8). Read before the
     * erasure, so a retry after a cut that already deleted the analyses reports false.
     */
    analyticsProvider: boolean;
    /** The volume backups still hold what was deleted until they expire. */
    backups: true;
    backupDays: 27;
    /** `plt_events`, `plt_audit_log` and `mdl_calls` carry ids and codes only, and stay. */
    idRecords: true;
    /** The visitor's browser keeps its session token in `sessionStorage`, or in `localStorage` until it expires when they opted into persistence. */
    browserSession: true;
  };
}

/** The delivery job gives up on a run after this long, so a request that started within it may still be running. */
const IN_FLIGHT_MS = deliverLeadJob.options.expireInSeconds * 1000;

const subjectsOf = (leads: ReadonlyArray<{ id: string; clientId: string }>) => leads.map((lead) => ({ type: "lead" as const, id: lead.id, clientId: lead.clientId }));

/** The erased leads whose delivery may be on its way: pending, and worked by the job within its own expiry window. */
function inFlight(erased: readonly ErasedLead[], now: number): PossiblyDeliveredLead[] {
  return erased.flatMap((lead) =>
    lead.delivery === "pending" && lead.lastAttemptAt !== null && now - lead.lastAttemptAt.getTime() <= IN_FLIGHT_MS
      ? [{ leadId: lead.id, lastAttemptAt: lead.lastAttemptAt }]
      : [],
  );
}

/**
 * Erases the leads and conversations the admin confirmed, and reports what stays outside. Admin only.
 *
 * Every attempt first reads what is about to go (the delivered leads, the external tool calls) and audits
 * each subject, then releases the cost pointers (`models`) and deletes the analyses (`analytics`), deletes the conversations, deletes the
 * leads **last** and releases the pointers and deletes the analyses once more. Each step is idempotent, so a retry after a cut runs the same
 * sequence: the leads are still there, and the report of the webhook deliveries is still complete. The
 * external tool calls live in the conversations, so a retry after the conversations went reports none of them (PRV-D5).
 *
 * A turn that was in flight when the request came can still write after the first read (PRV-D5): a
 * `save_contact` can capture a lead before the conversation goes (never after: `captureLead` holds the
 * conversation it writes about, LED-D19), and a model step can set the cost pointer again. So after the conversations are deleted the leads of those conversations are looked up
 * again and the ones that were not there before (nor ticked) are erased too (audited, and counted in the report); a lead of
 * these conversations that the admin did not tick stays. The pointers are released once more at the very end.
 * The audit is written before the deletions, so a cut cannot lose it; a retry writes it again (PRV-D4).
 */
export async function eraseSubject(scope: Scope, input: SubjectIds): Promise<ErasureReport> {
  assertAdmin(scope);
  const { leadIds, conversationIds } = parseInput(subjectIdsSchema, input);

  const [leads, conversations, analyses, before] = await Promise.all([
    exportLeads(scope, leadIds),
    exportConversations(scope, conversationIds),
    exportAnalyses(conversationIds),
    // Every lead the conversations had before anything was deleted: the admin ticked some of them and not others.
    findByConversations(scope, conversationIds),
  ]);
  const report = externalReport(leads, conversations);
  await auditSubjects(scope, "privacy.erase", [
    ...subjectsOf(leads),
    ...conversations.map(({ conversation }) => ({ type: "conversation" as const, id: conversation.id, clientId: conversation.clientId })),
  ]);

  // Both release what refers to the conversations before they go; if one fails the erasure stops here and a retry runs it again.
  await forgetConversations(conversationIds);
  await forgetAnalyses(conversationIds);
  const erasedConversations = await eraseConversations(scope, conversationIds);
  // Only a lead that was not there before, nor ticked: one captured by a turn in flight, found by its conversation, which no longer has to exist.
  // A lead of these conversations that the admin did not tick was in `before` and stays, also when this is a retry after a cut.
  const known = new Set([...leadIds.map((id) => id.toLowerCase()), ...before.map((lead) => lead.id)]);
  const late = (await findByConversations(scope, conversationIds)).filter((lead) => !known.has(lead.id));
  await auditSubjects(scope, "privacy.erase", subjectsOf(late));
  const erasedLeads = [...(await eraseLeads(scope, leadIds)), ...(late.length === 0 ? [] : await eraseLeads(scope, late.map((lead) => lead.id)))];
  await forgetConversations(conversationIds);
  // An analysis that finished while the conversations were being deleted was saved after the first call (it only saves for a conversation that still existed).
  await forgetAnalyses(conversationIds);

  // A delivery accepted after the first read and before the delete is in what the delete returned, as is every lead found late.
  const reported = new Set(report.deliveredLeads.map((lead) => lead.leadId));
  const accepted = erasedLeads.flatMap((lead) => (lead.deliveredAt === null || reported.has(lead.id) ? [] : [{ leadId: lead.id, deliveredAt: lead.deliveredAt }]));
  const delivered = [...report.deliveredLeads, ...accepted];
  const deliveredIds = new Set(delivered.map((lead) => lead.leadId));
  return {
    erased: { leads: erasedLeads.length, conversations: erasedConversations },
    outside: {
      deliveredLeads: delivered,
      possiblyDeliveredLeads: inFlight(erasedLeads, Date.now()).filter((lead) => !deliveredIds.has(lead.leadId)),
      externalToolCalls: report.externalToolCalls,
      providers: true,
      analyticsProvider: analyses.length > 0,
      backups: true,
      backupDays: 27,
      idRecords: true,
      browserSession: true,
    },
  };
}
