import { desc, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { assertAdmin, parseInput, uuidListSchema, type Scope } from "@/platform/domain";

import { ledLeads, type DeliveryState } from "../schema";
import { guarded } from "./errors";
import { normalizeEmail, normalizePhone } from "./lead-data";

/** Most leads a search returns, and most ids the other person channels take. */
export const MAX_PERSON_LEADS = 200;

export type LeadMatchReason = "email" | "phone";

/** A lead as a rights request lists it: where it is and why it matched, no values. */
export interface LeadMatch {
  id: string;
  botId: string;
  clientId: string;
  conversationId: string;
  createdAt: Date;
  /** Why it matched, in the order email, phone; empty when it was found by its conversation. */
  reasons: LeadMatchReason[];
}

export interface LeadSearch {
  /** Newest first, at most 200. */
  items: LeadMatch[];
  /** True when more matched than were returned. */
  truncated: boolean;
}

const findSchema = z
  .strictObject({
    // A NUL cannot be in a Postgres text: it is an invalid value, not a store failure.
    email: z.string().trim().min(1, "invalid").max(254, "too_long").refine((value) => !value.includes("\0"), "invalid").optional(),
    phone: z.string().trim().min(1, "invalid").max(40, "too_long").refine((value) => !value.includes("\0"), "invalid").optional(),
  })
  .refine((input) => input.email !== undefined || input.phone !== undefined, { message: "required", path: ["email"] });

const idsSchema = uuidListSchema(MAX_PERSON_LEADS);

const matchColumns = {
  id: ledLeads.id,
  botId: ledLeads.botId,
  clientId: ledLeads.clientId,
  conversationId: ledLeads.conversationId,
  createdAt: ledLeads.createdAt,
};

/**
 * The leads of a person, by email and/or phone, with the normalisation capture applies (`normalizeEmail`,
 * `normalizePhone`), so what was stored is what is found: the email in any case, the phone however it is
 * written once it has `+` or `00`. A form may ask for several emails or phones and only the main ones have their
 * column, so every value of the lead is compared too. A phone that cannot be normalised (no country) matches nothing,
 * because capture never stores one. Admin only. Both keys together find the leads of either.
 */
export async function findPerson(scope: Scope, input: { email?: string; phone?: string }): Promise<LeadSearch> {
  assertAdmin(scope);
  const { email, phone } = parseInput(findSchema, input);
  const emailNorm = email === undefined ? null : normalizeEmail(email);
  const phoneNorm = phone === undefined ? null : normalizePhone(phone);
  if (emailNorm === null && phoneNorm === null) return { items: [], truncated: false };
  const byEmail =
    emailNorm === null
      ? sql<boolean>`false`
      : sql<boolean>`(${ledLeads.emailNorm} = ${emailNorm} or exists (select 1 from jsonb_each_text(${ledLeads.data}) v where lower(v.value) = ${emailNorm}))`;
  const byPhone =
    phoneNorm === null
      ? sql<boolean>`false`
      : sql<boolean>`(${ledLeads.phoneNorm} = ${phoneNorm} or exists (select 1 from jsonb_each_text(${ledLeads.data}) v where v.value = ${phoneNorm}))`;
  const rows = await guarded(() =>
    getDb()
      .select({ ...matchColumns, byEmail, byPhone })
      .from(ledLeads)
      .where(or(byEmail, byPhone))
      .orderBy(desc(ledLeads.createdAt), desc(ledLeads.id))
      .limit(MAX_PERSON_LEADS + 1),
  );
  return {
    items: rows.slice(0, MAX_PERSON_LEADS).map(({ byEmail: emailMatches, byPhone: phoneMatches, ...lead }) => ({
      ...lead,
      reasons: [...(emailMatches ? (["email"] as const) : []), ...(phoneMatches ? (["phone"] as const) : [])],
    })),
    truncated: rows.length > MAX_PERSON_LEADS,
  };
}

/** The leads captured in these conversations (up to 200 ids), whether or not the conversations still exist. Admin only. */
export async function findByConversations(scope: Scope, conversationIds: readonly string[]): Promise<Omit<LeadMatch, "reasons">[]> {
  assertAdmin(scope);
  const ids = parseInput(idsSchema, conversationIds);
  if (ids.length === 0) return [];
  return guarded(() => getDb().select(matchColumns).from(ledLeads).where(inArray(ledLeads.conversationId, ids)).orderBy(desc(ledLeads.createdAt), desc(ledLeads.id)));
}

/** One lead with everything stored of it, for the person's access request. */
export interface LeadExport {
  id: string;
  botId: string;
  clientId: string;
  conversationId: string;
  appearanceId: string;
  language: string;
  /** The form's fields by key, as the visitor gave them. */
  fields: Record<string, string>;
  revision: number;
  delivery: DeliveryState;
  /** When the webhook accepted the latest delivered revision; null if none has been. */
  deliveredAt: Date | null;
  /** The minutes of work the webhook reported as saved (LED-D23); null when it reported none. */
  timeSavedMinutes: number | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Everything stored of up to 200 leads: the fields, the delivery state, when it was delivered and the minutes it saved.
 * Admin only. An id that no longer exists is left out, so repeating it after an erasure answers with what remains.
 */
export async function exportPerson(scope: Scope, leadIds: readonly string[]): Promise<LeadExport[]> {
  assertAdmin(scope);
  const ids = parseInput(idsSchema, leadIds);
  if (ids.length === 0) return [];
  const rows = await guarded(() =>
    getDb()
      .select({
        ...matchColumns,
        appearanceId: ledLeads.appearanceId,
        language: ledLeads.language,
        fields: ledLeads.data,
        revision: ledLeads.revision,
        delivery: ledLeads.delivery,
        deliveredAt: ledLeads.deliveredAt,
        timeSavedMinutes: ledLeads.timeSavedMinutes,
        updatedAt: ledLeads.updatedAt,
      })
      .from(ledLeads)
      .where(inArray(ledLeads.id, ids))
      .orderBy(ledLeads.createdAt, ledLeads.id),
  );
  return rows;
}

/** What an erased lead had already sent outside: the webhook's receiver keeps it. */
export interface ErasedLead {
  id: string;
  /** True when the webhook accepted some revision of the lead. */
  delivered: boolean;
  deliveredAt: Date | null;
  /** Where its delivery stood when it was deleted. */
  delivery: DeliveryState;
  /** When a delivery was last attempted; with no `deliveredAt`, the receiver may have the lead without having confirmed it. */
  lastAttemptAt: Date | null;
}

/**
 * Deletes up to 200 leads and says, for each one that existed, whether it had been delivered to the
 * webhook and when (the delivery is outside this core's reach). Admin only. Idempotent: ids already gone
 * are left out, not an error. A delivery queued for an erased lead finds no row and sends nothing. It
 * does not audit: `privacy` records each subject (PRV-D4).
 */
export async function erasePerson(scope: Scope, leadIds: readonly string[]): Promise<ErasedLead[]> {
  assertAdmin(scope);
  const ids = parseInput(idsSchema, leadIds);
  if (ids.length === 0) return [];
  const deleted = await guarded(() =>
    getDb()
      .delete(ledLeads)
      .where(inArray(ledLeads.id, ids))
      .returning({ id: ledLeads.id, deliveredAt: ledLeads.deliveredAt, delivery: ledLeads.delivery, lastAttemptAt: ledLeads.lastAttemptAt }),
  );
  return deleted.map(({ id, deliveredAt, delivery, lastAttemptAt }) => ({ id, delivered: deliveredAt !== null, deliveredAt, delivery, lastAttemptAt }));
}
