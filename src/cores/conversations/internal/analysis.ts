import { asc, desc, eq, inArray, lte, or, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { parseInput, uuidListSchema } from "@/platform/domain";

import { cnvConversations, cnvMessages } from "../schema";
import { guarded } from "./errors";
import type { FeedbackValue } from "./rules";

// Channels of work for `analytics` (CNV-D15): they take no scope and no client, so they are job channels,
// declared for that one consumer. They return ids, dates and counts, plus the text of one conversation
// from `analysisInput`, which only the analysis job reads.

/** Most ids `existingIds` takes: one batch of the orphan sweep. */
export const MAX_EXISTING_IDS = 500;

/**
 * What `analysisInput` hands to the model: the newest messages that fit in this many characters (code points), the
 * prompt ceiling of `models.generateObject` (MDL-D17). There is no limit on the number of messages; `analytics` drops the
 * oldest ones if the prompt around the transcript would pass the ceiling.
 */
export const ANALYSIS_MAX_CHARS = 100_000;

/** Most already-analysed conversations `analytics` may name in one call, and most bots it may ask to leave out. */
const MAX_ANALYZED = 10_000;
const MAX_SKIPPED_BOTS = 200;

const existingSchema = uuidListSchema(MAX_EXISTING_IDS);

/**
 * Which of these conversations still exist, in lower case. Admits up to 500 ids; a malformed id is
 * `InvalidInputError`. The sweep of orphan analyses and the check right before saving one ask it, since
 * `purgeExpired` returns a count and not the ids it deleted.
 */
export async function existingIds(ids: readonly string[]): Promise<string[]> {
  const wanted = parseInput(existingSchema, ids);
  if (wanted.length === 0) return [];
  const rows = await guarded(() => getDb().select({ id: cnvConversations.id }).from(cnvConversations).where(inArray(cnvConversations.id, wanted)));
  return rows.map((row) => row.id);
}

const idleSchema = z.strictObject({
  idleMinutes: z.int("invalid").min(1, "too_small").max(1440, "too_large"),
  since: z.date("invalid"),
  limit: z.int("invalid").min(1, "too_small").max(100, "too_large"),
  /** What `analytics` already has: a conversation is left out when its last message is already analysed or it ran out of runs. */
  analyzed: z.array(z.strictObject({ id: z.uuid("invalid"), analyzedUntil: z.date("invalid"), runs: z.int("invalid").min(0, "invalid").max(1000, "invalid") }), "invalid").max(MAX_ANALYZED, "too_many"),
  maxRuns: z.int("invalid").min(1, "too_small").max(100, "too_large"),
  /** The last conversation of the page before: only the ones after it in this order come back. */
  after: z.strictObject({ position: z.string("invalid").regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/, "invalid"), id: z.uuid("invalid") }).optional(),
  /** Bots whose conversations `analytics` cannot analyse in this pass (budget denied, no key, gone): all of theirs are left out, so they cannot fill the page. */
  skipBots: z.array(z.string().max(128), "invalid").max(MAX_SKIPPED_BOTS, "too_many").default([]),
});

export type IdleForAnalysisInput = z.input<typeof idleSchema>;

export interface IdleConversation {
  id: string;
  clientId: string;
  botId: string;
  appearanceId: string;
  /** Whole milliseconds, which is what `analytics` stores and compares (CNV-D15). */
  lastMessageAt: Date;
  /** `last_message_at` with its microseconds, to ask for what follows this one (`after`). */
  position: string;
  visitorMessages: number;
  assistantMessages: number;
}

interface IdleRow extends Record<string, unknown> {
  id: string;
  client_id: string;
  bot_id: string;
  appearance_id: string;
  last_ms: string;
  position: string;
  visitor: number;
  assistant: number;
}

/**
 * The conversations that are ready to analyse, oldest last message first: last message at or after `since`
 * and at least `idleMinutes` ago (by the database's clock), with a message from the visitor and an answer,
 * not a test conversation of the panel (CNV-D18), and not in `analyzed` with the same last message or `maxRuns` runs. It returns ids, dates and counts,
 * never text. `analytics` names what it has (`analyzed`) so this core never reads `ana_*`. With `after` it
 * goes on from a conversation of an earlier page, so a caller walks the whole window however much of it it discards.
 *
 * The instants are compared in whole milliseconds, because a JavaScript date cannot hold the microseconds
 * of `last_message_at`: an entry saved with the date this function returned is the same as the row.
 */
export async function idleForAnalysis(input: IdleForAnalysisInput): Promise<IdleConversation[]> {
  const { idleMinutes, since, limit, analyzed, maxRuns, after, skipBots } = parseInput(idleSchema, input);
  // A row comparison, so that the index of the order serves it. With microseconds: in milliseconds the same row would come back.
  const following = after ? sql`and (c.last_message_at, c.id) > (${after.position}::timestamptz, ${after.id}::uuid)` : sql``;
  const seen = JSON.stringify(analyzed.map((entry) => ({ id: entry.id, until: entry.analyzedUntil.toISOString(), runs: entry.runs })));
  const rows = await guarded(() =>
    getDb().execute<IdleRow>(sql`
      with seen as (
        select id, until, runs from jsonb_to_recordset(${seen}::jsonb) as s(id uuid, until timestamptz, runs int))
      select c.id, c.client_id, c.bot_id, c.appearance_id,
        floor(extract(epoch from date_trunc('milliseconds', c.last_message_at)) * 1000)::bigint as last_ms,
        to_char(c.last_message_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as position,
        k.visitor, k.assistant
      from cnv_conversations c
      cross join lateral (
        select (count(*) filter (where m.role = 'user'))::int as visitor, (count(*) filter (where m.role = 'assistant'))::int as assistant
        from cnv_messages m where m.conversation_id = c.id) k
      where c.last_message_at >= ${since.toISOString()}::timestamptz
        and not c.test
        and c.last_message_at <= now() - make_interval(mins => ${idleMinutes}::int)
        and k.visitor >= 1 and k.assistant >= 1
        ${following}
        and not exists (select 1 from jsonb_array_elements_text(${JSON.stringify(skipBots)}::jsonb) as skipped(id) where skipped.id = c.bot_id)
        and not exists (
          select 1 from seen s
          where s.id = c.id and (s.runs >= ${maxRuns}::int or s.until >= date_trunc('milliseconds', c.last_message_at)))
      order by c.last_message_at asc, c.id asc
      limit ${limit}`),
  );
  return rows.map((row) => ({
    id: row.id,
    clientId: row.client_id,
    botId: row.bot_id,
    appearanceId: row.appearance_id,
    lastMessageAt: new Date(Number(row.last_ms)),
    position: row.position,
    visitorMessages: row.visitor,
    assistantMessages: row.assistant,
  }));
}

export interface AnalysisMessage {
  role: "user" | "assistant";
  text: string;
  feedback: FeedbackValue | null;
}

export interface AnalysisInput {
  /** The conversation's last message as the messages below saw it, in whole milliseconds. */
  lastMessageAt: Date;
  /** Oldest first. */
  messages: AnalysisMessage[];
}

/**
 * What the model reads for one conversation: the role and text of its most recent messages, at most 100,000
 * characters (code points) in all, oldest first. A conversation's messages are only the visitor's
 * and the assistant's: the app never stores the outputs of tools (CNV-D10), so none can be here. The newest
 * message is always in, cut to the limit if it alone is longer. `null` for an unknown or malformed id, and for
 * a conversation without messages. No scope, no client: the one consumer is the analysis job.
 *
 * The date and the messages come from one repeatable-read transaction, so the date is the last message the
 * text includes (CNV-D15).
 */
export async function analysisInput(conversationId: string): Promise<AnalysisInput | null> {
  const id = parseInput(z.uuid("invalid"), conversationId);
  return guarded(() =>
    getDb().transaction(
      async (tx) => {
        const [conversation] = await tx
          .select({ last: sql<string>`floor(extract(epoch from date_trunc('milliseconds', ${cnvConversations.lastMessageAt})) * 1000)::bigint` })
          .from(cnvConversations)
          .where(eq(cnvConversations.id, id));
        if (!conversation?.last) return null;
        const recent = tx
          .select({
            id: cnvMessages.id,
            role: cnvMessages.role,
            text: cnvMessages.text,
            feedback: cnvMessages.feedback,
            chars: sql<number>`sum(char_length(${cnvMessages.text})) over (order by ${cnvMessages.id} desc)`.as("chars"),
            rank: sql<number>`row_number() over (order by ${cnvMessages.id} desc)`.as("rank"),
          })
          .from(cnvMessages)
          .where(eq(cnvMessages.conversationId, id))
          .orderBy(desc(cnvMessages.id))
          .as("recent");
        const rows = await tx
          .select({ role: recent.role, text: recent.text, feedback: recent.feedback })
          .from(recent)
          .where(or(lte(recent.chars, ANALYSIS_MAX_CHARS), eq(recent.rank, 1)))
          .orderBy(asc(recent.id));
        if (rows.length === 0) return null;
        return {
          lastMessageAt: new Date(Number(conversation.last)),
          // Only the newest can be over the limit, and only when it is the one message kept.
          messages: rows.map((row) => ({ role: row.role, text: [...row.text].slice(0, ANALYSIS_MAX_CHARS).join(""), feedback: row.feedback })),
        };
      },
      { isolationLevel: "repeatable read" },
    ),
  );
}
