/**
 * The tools `agent` offers by itself. Any other tool name in a conversation's tool calls is an external
 * one (a webhook or an MCP server of the bot), whose receiver keeps what it was sent: the erasure cannot
 * reach it, so the report names it (PRV-D5). `agent` does not export its tool names, and a second list
 * cannot sit in a core that `privacy` may import only through its surface, so the list is here and a test
 * checks every name against the source of `agent`.
 */
export const BUILTIN_TOOLS: readonly string[] = ["search_knowledge", "search_catalogue", "get_catalogue_item", "begin_contact", "save_contact"];

/**
 * The codes of a recorded call that say for certain that no request carrying it reached anybody: `agent` stopped it
 * before running it (the first four), `tools` refused it before sending, or `outbound` never opened the connection.
 * Any other code stays in the report, `timeout`, `network` and `redirect_refused` (an answer to a request that
 * arrived) included: a warning too many is better than a receiver left out.
 */
const NEVER_SENT: ReadonlySet<string> = new Set([
  "notice_required",
  "rate_limited",
  "call_limit",
  "not_retried",
  "not_found",
  "unavailable",
  "invalid_input",
  "secret_unreadable",
  "invalid_url",
  "invalid_request",
  "blocked_address",
  "dns_failed",
]);

/** A lead the receiver of the webhook has: erasing it here does not remove it there. */
export interface DeliveredLead {
  leadId: string;
  deliveredAt: Date;
}

/** A lead whose delivery was attempted and never confirmed: it may have reached the receiver. */
export interface PossiblyDeliveredLead {
  leadId: string;
  lastAttemptAt: Date;
}

/** A call to a tool outside the app, so what was sent stays with its receiver. The input is not repeated: it may hold personal data. */
export interface ExternalToolCall {
  conversationId: string;
  name: string;
  at: Date;
}

export interface ExternalReport {
  deliveredLeads: DeliveredLead[];
  externalToolCalls: ExternalToolCall[];
}

interface LeadLike {
  id: string;
  deliveredAt: Date | null;
}

interface ConversationLike {
  conversation: { id: string };
  toolCalls: Array<{ name: string; code: string | null; at: Date }>;
}

/** What the given leads and conversations sent outside the app. Pure: it reads what the cores already returned. */
export function externalReport(leads: readonly LeadLike[], conversations: readonly ConversationLike[]): ExternalReport {
  return {
    deliveredLeads: leads.flatMap((lead) => (lead.deliveredAt === null ? [] : [{ leadId: lead.id, deliveredAt: lead.deliveredAt }])),
    externalToolCalls: conversations.flatMap(({ conversation, toolCalls }) =>
      toolCalls
        .filter((call) => !BUILTIN_TOOLS.includes(call.name) && !NEVER_SENT.has(call.code ?? ""))
        .map((call) => ({ conversationId: conversation.id, name: call.name, at: call.at })),
    ),
  };
}
