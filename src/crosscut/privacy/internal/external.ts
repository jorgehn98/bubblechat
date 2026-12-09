/**
 * The tools `agent` offers by itself. Any other tool name in a conversation's tool calls is an external
 * one (a webhook or an MCP server of the bot), whose receiver keeps what it was sent: the erasure cannot
 * reach it, so the report names it (PRV-D5). `agent` does not export its tool names, and a second list
 * cannot sit in a core that `privacy` may import only through its surface, so the list is here and a test
 * checks every name against the source of `agent`.
 */
export const BUILTIN_TOOLS: readonly string[] = ["search_knowledge", "search_catalogue", "get_catalogue_item", "begin_contact", "save_contact"];

/** A lead the receiver of the webhook has: erasing it here does not remove it there. */
export interface DeliveredLead {
  leadId: string;
  deliveredAt: Date;
}

/** A lead whose delivery was running when it was erased: it may have reached the receiver. */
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
  toolCalls: Array<{ name: string; at: Date }>;
}

/** What the given leads and conversations sent outside the app. Pure: it reads what the cores already returned. */
export function externalReport(leads: readonly LeadLike[], conversations: readonly ConversationLike[]): ExternalReport {
  return {
    deliveredLeads: leads.flatMap((lead) => (lead.deliveredAt === null ? [] : [{ leadId: lead.id, deliveredAt: lead.deliveredAt }])),
    externalToolCalls: conversations.flatMap(({ conversation, toolCalls }) =>
      toolCalls.filter((call) => !BUILTIN_TOOLS.includes(call.name)).map((call) => ({ conversationId: conversation.id, name: call.name, at: call.at })),
    ),
  };
}
