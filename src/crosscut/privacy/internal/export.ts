import { exportConversations as exportAnalyses, type AnalysisExport } from "@/cores/analytics";
import { exportPerson as exportConversations, type PersonConversationExport } from "@/cores/conversations";
import { exportPerson as exportLeads, type LeadExport } from "@/cores/leads";
import { assertAdmin, parseInput, type Scope } from "@/platform/domain";

import { auditSubjects } from "./audit";
import { externalReport, type ExternalReport } from "./external";
import { subjectIdsSchema, type SubjectIds } from "./ids";

/**
 * What a person's access request returns. Serialise it with `JSON.stringify` (dates become ISO 8601);
 * `format` changes if its shape does. Tool outputs are not in it: the app never stores them.
 */
export interface SubjectExport {
  format: 1;
  exportedAt: Date;
  leads: LeadExport[];
  conversations: PersonConversationExport[];
  /** The analyses of those conversations (summary, intent, sentiment...), failed runs included (PRV-D8). */
  analyses: AnalysisExport[];
  /** What the app cannot give or take back: it went to a receiver outside it. */
  external: ExternalReport;
}

/**
 * Everything stored of the leads and conversations the admin confirmed, as one JSON-ready object. Admin
 * only. Ids already gone are left out. The export is audited per subject before it is returned, so
 * data never leaves without its trail; the object is built for the caller and kept nowhere (PRV-D4).
 */
export async function exportSubject(scope: Scope, input: SubjectIds): Promise<SubjectExport> {
  assertAdmin(scope);
  const { leadIds, conversationIds } = parseInput(subjectIdsSchema, input);
  const [leads, conversations, analyses] = await Promise.all([exportLeads(scope, leadIds), exportConversations(scope, conversationIds), exportAnalyses(conversationIds)]);
  await auditSubjects(scope, "privacy.export", [
    ...leads.map((lead) => ({ type: "lead" as const, id: lead.id, clientId: lead.clientId })),
    ...conversations.map(({ conversation }) => ({ type: "conversation" as const, id: conversation.id, clientId: conversation.clientId })),
  ]);
  return { format: 1, exportedAt: new Date(), leads, conversations, analyses, external: externalReport(leads, conversations) };
}
