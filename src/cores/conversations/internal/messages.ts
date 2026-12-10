import { asc, desc, eq, lte, or, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Db } from "@/platform/db";
import { parseRecord } from "@/platform/events/codes";

import { cnvConversations, cnvMessages } from "../schema";
import { guarded } from "./errors";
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
}

const visitorSchema = z.strictObject({ conversationId: z.uuid(), text: z.unknown() });
const assistantSchema = z.strictObject({ conversationId: z.uuid(), text: z.string(), complete: z.boolean() });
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
 * Nothing is stored for an empty answer (null). A long answer is stored whole.
 */
export async function appendAssistantMessage(
  input: { conversationId: string; text: string; complete: boolean },
  db?: Db,
): Promise<StoredMessage | null> {
  const { conversationId, text, complete } = parseRecord(assistantSchema, input, "assistant message");
  const stored = assistantText(text, complete);
  return stored ? append(db ?? getDb(), { conversationId, role: "assistant", ...stored }) : null;
}

/**
 * What the model reads of a conversation: every message, oldest first, or only the newest `last` ones when the bot sets
 * a window (BOT-D12), without the assistant messages the window would open with: a conversation the model reads
 * starts with the visitor. No other bound: a conversation too long for the model is for OpenRouter to compress
 * (AGT-D4). An unknown conversation has no messages.
 */
export async function conversationMessages(input: { conversationId: string; last?: number }, db?: Db): Promise<HistoryMessage[]> {
  const { conversationId, last } = parseRecord(messagesSchema, input, "conversation messages query");
  const handle = db ?? getDb();
  const select = {
    id: cnvMessages.id,
    role: cnvMessages.role,
    text: cnvMessages.text,
    at: cnvMessages.at,
    complete: cnvMessages.complete,
  };
  const newest = handle.select(select).from(cnvMessages).where(eq(cnvMessages.conversationId, conversationId)).orderBy(desc(cnvMessages.id));
  const rows = await guarded(() =>
    last === undefined
      ? handle.select(select).from(cnvMessages).where(eq(cnvMessages.conversationId, conversationId)).orderBy(asc(cnvMessages.id))
      : handle.select().from(newest.limit(last).as("newest")).orderBy(asc(sql`id`)),
  );
  const first = last === undefined ? 0 : rows.findIndex((row) => row.role !== "assistant");
  return (first < 0 ? [] : rows.slice(first)).map(({ role, text, at, complete }) => ({ role, text, at, complete }));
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
      .select({ role: recent.role, text: recent.text, at: recent.at, complete: recent.complete })
      .from(recent)
      .where(or(lte(recent.chars, maxChars), eq(recent.rank, 1)))
      .orderBy(asc(recent.id)),
  );
}