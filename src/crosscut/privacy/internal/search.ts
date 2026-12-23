import { randomUUID } from "node:crypto";

import { z } from "zod";

import { findByConversations, findPerson as findLeads } from "@/cores/leads";
import { findPerson as findConversations } from "@/cores/conversations";
import { record } from "@/platform/audit";
import { actorOf, assertAdmin, isUuid, parseInput, type Scope } from "@/platform/domain";

export type SubjectQuery = { email: string } | { phone: string } | { conversationId: string };

const phoneDigits = (phone: string) => phone.replace(/\D/g, "").length;

/**
 * What the cores accept, checked here too so a search they would refuse is refused before it is audited
 * (the audit says a search was made): an email is whole (`@`, at least 3 characters), a phone has 7 to 20
 * digits, a conversation id is a uuid, and there is exactly one of them. The error names the key it refuses.
 */
const querySchema = z
  .strictObject({
    email: z.string().trim().min(3, "invalid").max(254, "too_long").includes("@", "invalid").refine((value) => !value.includes("\0"), "invalid").optional(),
    phone: z
      .string()
      .max(40, "too_long")
      .refine((phone) => !phone.includes("\0"), "invalid")
      .refine((phone) => phoneDigits(phone) >= 7 && phoneDigits(phone) <= 20, "invalid")
      .optional(),
    conversationId: z.string().max(64, "too_long").refine(isUuid, "invalid").optional(),
  })
  .refine((query) => Object.values(query).filter((value) => value !== undefined).length === 1, "invalid");

/** A lead the admin may confirm as the person's. */
export interface LeadCandidate {
  id: string;
  botId: string;
  clientId: string;
  conversationId: string;
  createdAt: Date;
  /** `conversation`: it was captured in a conversation that matched, or in the one searched by id, which may be gone. */
  reasons: Array<"email" | "phone" | "conversation">;
}

/** A conversation the admin may confirm as the person's. */
export interface ConversationCandidate {
  id: string;
  botId: string;
  clientId: string;
  startedAt: Date;
  lastMessageAt: Date | null;
  /** `lead`: it is where a matching lead was captured. */
  reasons: Array<"email" | "phone" | "id" | "lead">;
}

export interface SubjectSearch {
  /** Newest first. */
  leads: LeadCandidate[];
  /** Most recent message first. */
  conversations: ConversationCandidate[];
  /** True when a search was cut by its limit or its time: what is listed may not be everything. */
  truncated: boolean;
}

/**
 * Finds the candidates of a rights request by one key: an email, a phone or a conversation id. Admin only.
 * Leads come from their stored emails and phones, from the conversations that matched and from the id searched; conversations
 * come from the visitor's text, their id and the leads found, each once with every reason it matched. Nothing
 * is deleted or changed: the admin confirms the candidates, and erases or exports them by id.
 * The audit records that a search happened and which key it used (`email`, `phone`...), under a random request
 * id, and never the value searched (PRV-D4).
 */
export async function findSubject(scope: Scope, input: SubjectQuery): Promise<SubjectSearch> {
  assertAdmin(scope);
  const query = parseInput(querySchema, input);
  await record(actorOf(scope), { type: "privacy_request", id: randomUUID() }, { action: "privacy.search", fields: Object.keys(query) });

  const [byKey, inConversations] = await Promise.all([
    "conversationId" in query ? { items: [], truncated: false } : findLeads(scope, query),
    findConversations(scope, query),
  ]);

  const leads = new Map<string, LeadCandidate>(byKey.items.map((lead) => [lead.id, { ...lead, reasons: [...lead.reasons] }]));
  // The id searched counts even if its conversation is gone: the lead outlives it (LED-D2).
  const conversationIds = new Set(inConversations.items.map((conversation) => conversation.id));
  if ("conversationId" in query && query.conversationId) conversationIds.add(query.conversationId);
  for (const lead of await findByConversations(scope, [...conversationIds])) {
    const known = leads.get(lead.id);
    if (known) known.reasons.push("conversation");
    else leads.set(lead.id, { ...lead, reasons: ["conversation"] });
  }

  const conversations = new Map<string, ConversationCandidate>(inConversations.items.map((conversation) => [conversation.id, { ...conversation, reasons: [...conversation.reasons] }]));
  // A lead outlives its conversation (LED-D2): the one that is still there is a candidate too, however its text reads. At most 200 leads, one lookup by id each.
  for (const lead of leads.values()) {
    const known = conversations.get(lead.conversationId);
    if (known) {
      known.reasons.push("lead");
      continue;
    }
    for (const found of (await findConversations(scope, { conversationId: lead.conversationId })).items) conversations.set(found.id, { ...found, reasons: ["lead"] });
  }

  return {
    leads: [...leads.values()].toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)),
    conversations: [...conversations.values()].toSorted((a, b) => (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0) || b.id.localeCompare(a.id)),
    truncated: byKey.truncated || inConversations.truncated,
  };
}
