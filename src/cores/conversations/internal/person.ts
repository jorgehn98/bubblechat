import { and, asc, desc, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { containsPattern, getDb, safeErrorCode, type Executor } from "@/platform/db";
import { assertAdmin, InvalidInputError, isUuid, parseInput, uuidListSchema, type Scope } from "@/platform/domain";

import { cnvConversations, cnvMessages, cnvToolCalls } from "../schema";
import { guarded } from "./errors";
import type { FeedbackValue } from "./rules";

/** Most conversations a person search returns, and most ids the export and the erasure take. */
export const MAX_PERSON_RESULTS = 200;

/** A search in message text gives up after this long and says so (CNV-D14). */
const SEARCH_TIMEOUT_MS = 10_000;

const MIN_PHONE_DIGITS = 7;
const MAX_PHONE_DIGITS = 20;

/**
 * The characters an address continues with. An email is found only between characters that are not one of
 * these, so `ana@x.com` is not inside `juana@x.com`, `ana@x.com.mx` or `x.ana@x.com`. A dot right after
 * the address, at the end of a sentence, does not continue it: `ana@x.com.` is the address, `ana@x.com.mx` is not.
 * Only Latin letters without accents count: Chinese or Japanese is written against the address with no space.
 */
const ADDRESS_CHARS = "A-Za-z0-9_.%+-";

/** Escapes what a regular expression reads as syntax, so the email is matched as the characters it is. */
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * What a visitor may write between the digits of a phone: anything but a letter or a digit, so typographic
 * spaces and dashes and invisible characters count too. Removed from the message text before comparing digits;
 * letters stay, so digits that words keep apart are not joined.
 */
const PHONE_SEPARATORS = "[^[:alnum:]]";

export type PersonMatchReason = "email" | "phone" | "id";

export interface PersonConversation {
  id: string;
  botId: string;
  clientId: string;
  startedAt: Date;
  /** Null for a session that never received a message (only an id search can find it). */
  lastMessageAt: Date | null;
  /** Why it matched, in the order email, phone, id. */
  reasons: PersonMatchReason[];
}

export interface PersonSearch {
  /** Most recent message first, at most 200. */
  items: PersonConversation[];
  /** True when more matched than were returned, or a text search ran out of time: what is listed may not be everything. */
  truncated: boolean;
}

export interface FindPersonOptions {
  /** The time limit of each text search; 10 s by default. A test lowers it to force the cut. */
  statementTimeoutMs?: number;
}

const findSchema = z
  .strictObject({
    // A NUL cannot be in a Postgres text: it is an invalid value, not a store failure.
    email: z.string().trim().min(3, "invalid").max(254, "too_long").includes("@", "invalid").refine((value) => !value.includes("\0"), "invalid").optional(),
    phone: z.string().max(40, "too_long").refine((value) => !value.includes("\0"), "invalid").optional(),
    conversationId: z.string().refine(isUuid, "invalid").optional(),
  })
  .refine((input) => input.email !== undefined || input.phone !== undefined || input.conversationId !== undefined, { message: "required", path: ["email"] });

export type FindPersonInput = z.input<typeof findSchema>;

const columns = {
  id: cnvConversations.id,
  botId: cnvConversations.botId,
  clientId: cnvConversations.clientId,
  startedAt: cnvConversations.createdAt,
  lastMessageAt: cnvConversations.lastMessageAt,
};

type Found = Omit<PersonConversation, "reasons">;

/**
 * Conversations with a visitor message that satisfies `textMatch` (an expression over `m.text`), most recent
 * first. The correlated name is written out because Drizzle prints a column of the outer table without it
 * inside a subquery, which would bind it to the messages.
 */
async function searchText(textMatch: SQL, timeoutMs: number): Promise<{ rows: Found[]; timedOut: boolean }> {
  try {
    const rows = await getDb().transaction(async (tx: Executor) => {
      // set_config(..., true) is SET LOCAL with a bound value.
      await tx.execute(sql`select set_config('statement_timeout', ${`${timeoutMs}ms`}, true)`);
      return tx
        .select(columns)
        .from(cnvConversations)
        .where(
          and(
            isNotNull(cnvConversations.lastMessageAt),
            sql`exists (select 1 from cnv_messages m where m.conversation_id = cnv_conversations.id and m.role = 'user' and ${textMatch})`,
          ),
        )
        .orderBy(desc(cnvConversations.lastMessageAt), desc(cnvConversations.id))
        .limit(MAX_PERSON_RESULTS + 1);
    });
    return { rows, timedOut: false };
  } catch (error) {
    // 57014: query_canceled by statement_timeout. The transaction is gone, so the search yields nothing, but the others still run.
    if (safeErrorCode(error) === "57014") return { rows: [], timedOut: true };
    throw error;
  }
}

const byTime = (a: PersonConversation, b: PersonConversation) =>
  (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0) || b.id.localeCompare(a.id);

/**
 * Finds the conversations of a person for a rights request, admin only (ForbiddenError for a client
 * scope). Any of three keys: the conversation's id; an email, as a case-insensitive piece of a visitor
 * message; a phone, by its digits (7 to 20) over the visitor messages with their separators removed
 * (everything but letters and digits). Each text search is bounded to 10 s and 200 conversations
 * and `truncated` says when either cut it; a timed-out search contributes nothing. The query is never
 * logged or stored.
 */
export async function findPerson(scope: Scope, input: FindPersonInput, options: FindPersonOptions = {}): Promise<PersonSearch> {
  assertAdmin(scope);
  const { email, phone, conversationId } = parseInput(findSchema, input);
  const digits = phone?.replace(/\D/g, "");
  if (digits !== undefined && (digits.length < MIN_PHONE_DIGITS || digits.length > MAX_PHONE_DIGITS)) throw new InvalidInputError({ phone: "invalid" });
  const timeoutMs = options.statementTimeoutMs ?? SEARCH_TIMEOUT_MS;

  return guarded(async () => {
    const found = new Map<string, PersonConversation>();
    let truncated = false;
    const add = (rows: Found[], reason: PersonMatchReason) => {
      if (rows.length > MAX_PERSON_RESULTS) truncated = true;
      for (const row of rows.slice(0, MAX_PERSON_RESULTS)) {
        const known = found.get(row.id);
        if (known) known.reasons.push(reason);
        else found.set(row.id, { ...row, reasons: [reason] });
      }
    };

    if (email !== undefined) {
      // ILIKE first, as a CASE so the order is guaranteed: the regular expression only runs on messages that contain the text at all.
      const bounded = `(^|[^${ADDRESS_CHARS}])${escapeRegex(email)}($|[^${ADDRESS_CHARS}]|[.]($|[^A-Za-z0-9_%+-]))`;
      const result = await searchText(sql`case when m.text ilike ${containsPattern(email)} then m.text ~* ${bounded} else false end`, timeoutMs);
      truncated ||= result.timedOut;
      add(result.rows, "email");
    }
    if (digits !== undefined) {
      const result = await searchText(sql`regexp_replace(m.text, ${PHONE_SEPARATORS}, '', 'g') like ${`%${digits}%`}`, timeoutMs);
      truncated ||= result.timedOut;
      add(result.rows, "phone");
    }
    if (conversationId !== undefined) add(await getDb().select(columns).from(cnvConversations).where(eq(cnvConversations.id, conversationId)), "id");

    const items = [...found.values()].toSorted(byTime);
    if (items.length > MAX_PERSON_RESULTS) truncated = true;
    return { items: items.slice(0, MAX_PERSON_RESULTS), truncated };
  });
}

/** One conversation of a person, with everything stored about it. */
export interface PersonConversationExport {
  conversation: {
    id: string;
    botId: string;
    clientId: string;
    appearanceId: string;
    language: string;
    startedAt: Date;
    lastMessageAt: Date | null;
  };
  /** Every message, oldest first. */
  messages: Array<{ role: "user" | "assistant"; text: string; complete: boolean; at: Date; feedback: FeedbackValue | null; feedbackAt: Date | null }>;
  /** Every tool call, oldest first. The output of a tool is never stored, only how many results it had. */
  toolCalls: Array<{
    name: string;
    status: "ok" | "error";
    code: string | null;
    durationMs: number;
    /** The input as the caller redacted and recorded it; null when there was none. */
    input: unknown | null;
    resultCount: number | null;
    /** The minutes of work its destination reported as saved (CNV-D19); null when it reported none. */
    timeSavedMinutes: number | null;
    at: Date;
  }>;
}

const idsSchema = uuidListSchema(MAX_PERSON_RESULTS);

/**
 * Everything stored (but the send ids and attempts, CNV-D21) of up to 200 conversations, for the person's access request: the conversation,
 * all its messages and its tool calls, from one snapshot. Admin only. An id that no longer exists is
 * left out, so repeating the call after an erasure answers with what remains.
 */
export async function exportPerson(scope: Scope, conversationIds: readonly string[]): Promise<PersonConversationExport[]> {
  assertAdmin(scope);
  const ids = parseInput(idsSchema, conversationIds);
  if (ids.length === 0) return [];
  return guarded(() =>
    getDb().transaction(
      async (tx) => {
        const conversations = await tx
          .select({ ...columns, appearanceId: cnvConversations.appearanceId, language: cnvConversations.language })
          .from(cnvConversations)
          .where(inArray(cnvConversations.id, ids))
          .orderBy(asc(cnvConversations.createdAt), asc(cnvConversations.id));
        const messages = await tx
          .select({ conversationId: cnvMessages.conversationId, role: cnvMessages.role, text: cnvMessages.text, complete: cnvMessages.complete, at: cnvMessages.at, feedback: cnvMessages.feedback, feedbackAt: cnvMessages.feedbackAt })
          .from(cnvMessages)
          .where(inArray(cnvMessages.conversationId, ids))
          .orderBy(asc(cnvMessages.id));
        const toolCalls = await tx
          .select({
            conversationId: cnvToolCalls.conversationId,
            name: cnvToolCalls.name,
            status: cnvToolCalls.status,
            code: cnvToolCalls.code,
            durationMs: cnvToolCalls.durationMs,
            input: cnvToolCalls.input,
            resultCount: cnvToolCalls.resultCount,
            timeSavedMinutes: cnvToolCalls.timeSavedMinutes,
            at: cnvToolCalls.at,
          })
          .from(cnvToolCalls)
          .where(inArray(cnvToolCalls.conversationId, ids))
          .orderBy(asc(cnvToolCalls.at), asc(cnvToolCalls.id));
        return conversations.map(({ appearanceId, language, ...summary }) => ({
          conversation: { ...summary, appearanceId, language },
          messages: messages.filter((m) => m.conversationId === summary.id).map(({ conversationId: _id, ...message }) => message),
          toolCalls: toolCalls.filter((t) => t.conversationId === summary.id).map(({ conversationId: _id, ...call }) => call),
        }));
      },
      { isolationLevel: "repeatable read" },
    ),
  );
}

/**
 * Deletes up to 200 conversations with their messages and tool calls, for the person's erasure request,
 * and returns how many existed. Admin only. Idempotent: ids already gone are not an error and count 0.
 * It does not audit: `privacy` records each subject (PRV-D4).
 */
export async function erasePerson(scope: Scope, conversationIds: readonly string[]): Promise<number> {
  assertAdmin(scope);
  const ids = parseInput(idsSchema, conversationIds);
  if (ids.length === 0) return 0;
  const deleted = await guarded(() => getDb().delete(cnvConversations).where(inArray(cnvConversations.id, ids)).returning({ id: cnvConversations.id }));
  return deleted.length;
}
