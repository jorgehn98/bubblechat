import { erasePerson as eraseConversations, exportPerson as exportConversations } from "@/cores/conversations";
import { erasePerson as eraseLeads, exportPerson as exportLeads } from "@/cores/leads";
import { forgetConversations } from "@/cores/models";
import { assertAdmin, parseInput, type Scope } from "@/platform/domain";

import { auditSubjects } from "./audit";
import { externalReport, type DeliveredLead, type ExternalToolCall } from "./external";
import { subjectIdsSchema, type SubjectIds } from "./ids";

/** What an erasure did and what it could not do. */
export interface ErasureReport {
  erased: { leads: number; conversations: number };
  outside: {
    /** Leads the webhook had accepted: the receiver keeps them. */
    deliveredLeads: DeliveredLead[];
    /** Calls to tools outside the app (webhooks, MCP servers): what was sent stays there. */
    externalToolCalls: ExternalToolCall[];
    /** The model providers received the text of the messages; their retention is theirs (`data_collection: "deny"` by default, `zdr` optional). */
    providers: true;
    /** The volume backups still hold what was deleted until they expire. */
    backups: true;
    backupDays: 27;
    /** `plt_events`, `plt_audit_log` and `mdl_calls` carry ids and codes only, and stay. */
    idRecords: true;
    /** The visitor's browser keeps its session token in `sessionStorage` until the tab closes. */
    browserSession: true;
  };
}

/**
 * Erases the leads and conversations the admin confirmed, and reports what stays outside. Admin only.
 *
 * Every attempt first reads what is about to go (the delivered leads, the external tool calls) and audits
 * each subject, then releases the cost pointers (`models`), deletes the conversations and deletes the
 * leads **last**. Each step is idempotent, so a retry after a cut runs the same sequence: the leads are
 * still there, and the report of the webhook deliveries is still complete. The external tool calls live in
 * the conversations, so a retry after the conversations went reports none of them (PRV-D5).
 * The audit is written before the deletions, so a cut cannot lose it; a retry writes it again (PRV-D4).
 */
export async function eraseSubject(scope: Scope, input: SubjectIds): Promise<ErasureReport> {
  assertAdmin(scope);
  const { leadIds, conversationIds } = parseInput(subjectIdsSchema, input);

  const [leads, conversations] = await Promise.all([exportLeads(scope, leadIds), exportConversations(scope, conversationIds)]);
  const report = externalReport(leads, conversations);
  await auditSubjects(scope, "privacy.erase", [
    ...leads.map((lead) => ({ type: "lead" as const, id: lead.id, clientId: lead.clientId })),
    ...conversations.map(({ conversation }) => ({ type: "conversation" as const, id: conversation.id, clientId: conversation.clientId })),
  ]);

  await forgetConversations(conversationIds);
  const erasedConversations = await eraseConversations(scope, conversationIds);
  const erasedLeads = await eraseLeads(scope, leadIds);

  // A delivery accepted after the first read and before the delete is in what the delete returned.
  const known = new Set(report.deliveredLeads.map((lead) => lead.leadId));
  const late = erasedLeads.flatMap((lead) => (lead.deliveredAt === null || known.has(lead.id) ? [] : [{ leadId: lead.id, deliveredAt: lead.deliveredAt }]));
  return {
    erased: { leads: erasedLeads.length, conversations: erasedConversations },
    outside: {
      deliveredLeads: [...report.deliveredLeads, ...late],
      externalToolCalls: report.externalToolCalls,
      providers: true,
      backups: true,
      backupDays: 27,
      idRecords: true,
      browserSession: true,
    },
  };
}
