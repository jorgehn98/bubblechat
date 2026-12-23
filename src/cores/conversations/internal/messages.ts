import { asc, desc, eq, lte, or, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Db } from "@/platform/db";
import { parseRecord } from "@/platform/events/codes";

import { cnvConversations, cnvMessages } from "../schema";
import { guarded } from "./errors";
import { MESSAGE_REF_PATTERN, type FeedbackValue } from "./rules";
import { assistantText, visitorText } from "./text";

export interface StoredMessage {
  messageId: number;
  at: Date;
  /** The text as stored, after the store's own cleanup and cut (which may differ from the text given). */
  text: string;
}

export interface HistoryMessage {
  role: "user" | "assistant";
  text: string;
  at: Date;
  complete: boolean;
  /** The opaque reference an assistant answer is rated by; null for visitor messages and rows without one. */
  ref: string | null;
  feedback: FeedbackValue | null;
}

const visitorSchema = z.strictObject({ conversationId: z.uuid(), text: z.unknown() });
const assistantSchema = z.strictObject({
  conversationId: z.uuid(),
  text: z.string(),
  complete: z.boolean(),
  ref: z.string().regex(MESSAGE_REF_PATTERN, "invalid").optional(),
});
const messagesSchema = z.strictObject({ conversationId: z.uuid(), last: z.int().min(1).optional() });
const historySchema = z.strictObject({
  conversationId: z.uuid(),
  maxMessages: z.int().min(1).max(100).default(40),
  maxChars: z.int().min(1).max(100_000).default(32_000),
});

/** Inserts the message and moves the conversation's last_message_at forward, in one short transaction. */
function append(db: Db, message: typeof cnvMessages.$inferInsert): Promise<StoredMessage> {
  return guarded(() =>
    db.transaction(async (tx) => {
      const [row] = await tx.insert(cnvMessages).values(message).returning({ messageId: cnvMessages.id, at: cnvMessages.at, text: cnvMessages.text });
      if (!row) throw new Error("Message insert returned no row");
      // now() is the transaction's start time, so it equals the message's `at`.
      await tx
        .update(cnvConversations)
        .set({ lastMessageAt: sql`greatest(${cnvConversations.lastMessageAt}, now())` })
        .where(eq(cnvConversations.id, message.conversationId));
      return row;
    }),
  );
}

/**
 * Stores the visitor's message, trimmed, in its own write. The turn calls it
 * before the model, so a failed turn never loses the message. Throws InvalidMessageError if the text breaks a rule (length,
 * NUL, lone surrogates) and ConversationsStoreError if the write fails.
 * Takes the pool, never a transaction that the turn would hold open.
 */
export async function appendVisitorMessage(input: { conversationId: string; text: string }, db?: Db): Promise<StoredMessage> {
  const { conversationId, text } = parseRecord(visitorSchema, input, "visitor message");
  return append(db ?? getDb(), { conversationId, role: "user", text: visitorText(text) });
}

/**
 * Stores the assistant's answer in its own write, after the stream ends.
 * Nothing is stored for an empty answer or one of only spaces (null). A long answer is stored whole.
 */
export async function appendAssistantMessage(
  input: { conversationId: string; text: string; complete: boolean; ref?: string },
  db?: Db,
): Promise<StoredMessage | null> {
  const { conversationId, text, complete, ref } = parseRecord(assistantSchema, input, "assistant message");
  const stored = assistantText(text, complete);
  return stored ? append(db ?? getDb(), { conversationId, role: "assistant", ...stored, ...(ref === undefined ? {} : { ref }) }) : null;
}

/**
 * Anti-abuse fuse of what the model reads, in characters (Unicode code points). It is not a limit of the model's
 * work: OpenRouter compresses a conversation long before this (AGT-D4). It is there because answers have no length
 * limit and a visitor can ask for very long ones many times, so reading a whole conversation into memory, into the
 * request body and into the SDK's copies could take the process down. Normal use never reaches it.
 */
const MAX_MODEL_CONVERSATION_CHARS = 2_000_000;

/**
 * What the model reads of a conversation, oldest first: the whole conversation, or only the newest `last` messages
 * when the bot sets a window (BOT-D12). It does not open with assistant messages (the conversation the model reads
 * starts with the visitor), and beyond MAX_MODEL_CONVERSATION_CHARS the oldest messages are dropped; the newest
 * message always stays. An answer of only spaces, which older versions stored, is left out. No other bound: a
 * conversation too long for the model is for OpenRouter to compress (AGT-D4). An unknown conversation has no messages.
 */
export async function conversationMessages(
  input: { conversationId: string; last?: number },
  db?: Db,
): Promise<Array<Pick<HistoryMessage, "role" | "text" | "at" | "complete">>> {
  const { conversationId, last } = parseRecord(messagesSchema, input, "conversation messages query");
  const handle = db ?? getDb();
  const newest = handle
    .select({
      id: cnvMessages.id,
      role: cnvMessages.role,
      text: cnvMessages.text,
      at: cnvMessages.at,
      complete: cnvMessages.complete,
      chars: sql<number>`sum(char_length(${cnvMessages.text})) over (order by ${cnvMessages.id} desc)`.as("chars"),
      rank: sql<number>`row_number() over (order by ${cnvMessages.id} desc)`.as("rank"),
    })
    .from(cnvMessages)
    .where(eq(cnvMessages.conversationId, conversationId))
    .orderBy(desc(cnvMessages.id))
    .$dynamic();
  const recent = (last === undefined ? newest : newest.limit(last)).as("recent");
  const stored = await guarded(() =>
    handle
      .select({ role: recent.role, text: recent.text, at: recent.at, complete: recent.complete })
      .from(recent)
      .where(or(lte(recent.chars, MAX_MODEL_CONVERSATION_CHARS), eq(recent.rank, 1)))
      .orderBy(asc(recent.id)),
  );
  const rows = stored.filter((row) => row.role !== "assistant" || row.text.trim() !== "");
  // Never drops the newest message, so the model always has something to answer.
  const first = rows.slice(0, -1).findIndex((row) => row.role !== "assistant");
  return rows.slice(first < 0 ? Math.max(rows.length - 1, 0) : first);
}

/**
 * The most recent messages of a conversation that fit both bounds, oldest
 * first: at most `maxMessages` (default 40, up to 100) and `maxChars`
 * characters in total (Unicode code points; default 32000, up to 100000).
 * The newest message is always included, even if it alone exceeds `maxChars`,
 * so a conversation with messages never has an empty history.
 *
 * It relies on the plan, not on the query's semantics, to read little: Postgres
 * can scan cnv_messages_conversation_idx backwards, compute both windows (same
 * order) as rows stream, and stop at the LIMIT, reading at most `maxMessages`
 * rows. Nothing here forces that plan.
 */
export async function history(
  input: { conversationId: string; maxMessages?: number; maxChars?: number },
  db?: Db,
): Promise<HistoryMessage[]> {
  const { conversationId, maxMessages, maxChars } = parseRecord(historySchema, input, "history query");
  const handle = db ?? getDb();
  const recent = handle
    .select({
      id: cnvMessages.id,
      role: cnvMessages.role,
      text: cnvMessages.text,
      at: cnvMessages.at,
      complete: cnvMessages.complete,
      ref: cnvMessages.ref,
      feedback: cnvMessages.feedback,
      chars: sql<number>`sum(char_length(${cnvMessages.text})) over (order by ${cnvMessages.id} desc)`.as("chars"),
      rank: sql<number>`row_number() over (order by ${cnvMessages.id} desc)`.as("rank"),
    })
    .from(cnvMessages)
    .where(eq(cnvMessages.conversationId, conversationId))
    .orderBy(desc(cnvMessages.id))
    .limit(maxMessages)
    .as("recent");
  return guarded(() =>
    handle
      .select({ role: recent.role, text: recent.text, at: recent.at, complete: recent.complete, ref: recent.ref, feedback: recent.feedback })
      .from(recent)
      .where(or(lte(recent.chars, maxChars), eq(recent.rank, 1)))
      .orderBy(asc(recent.id)),
  );
}