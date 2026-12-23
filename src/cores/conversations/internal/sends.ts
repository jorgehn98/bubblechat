import { and, eq, gt, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Db } from "@/platform/db";
import { parseRecord } from "@/platform/events/codes";

import { cnvConversations, cnvMessages } from "../schema";
import { guarded } from "./errors";
import { HAS_SEND, SEND_KEY, store, STORED } from "./messages";
import { MAX_SEND_ATTEMPT, SEND_ID_PATTERN } from "./rules";
import { visitorText } from "./text";

// A send is one message of the visitor, however many times the widget repeats its request (CNV-D21).

/** What is stored of a send. */
export interface SendState {
  /** The question, as stored. */
  text: string;
  /** The last attempt accepted: it has generated already, or is doing it. */
  attempt: number;
  answer: { text: string; complete: boolean; ref: string | null } | null;
  /** The visitor asked something else after it. */
  superseded: boolean;
}

const sendSchema = z.strictObject({ conversationId: z.uuid(), sendId: z.string().regex(SEND_ID_PATTERN, "invalid") });
const acceptSchema = sendSchema.extend({ attempt: z.int().min(1).max(MAX_SEND_ATTEMPT), text: z.unknown() });

/** The state of a send in this conversation, or null if the conversation does not have it (another one may). */
export async function sendState(input: { conversationId: string; sendId: string }, db?: Db): Promise<SendState | null> {
  const { conversationId, sendId } = parseRecord(sendSchema, input, "send");
  const handle = db ?? getDb();
  return guarded(async () => {
    const rows = await handle
      .select({ id: cnvMessages.id, role: cnvMessages.role, text: cnvMessages.text, attempt: cnvMessages.sendAttempt, complete: cnvMessages.complete, ref: cnvMessages.ref })
      .from(cnvMessages)
      .where(and(eq(cnvMessages.conversationId, conversationId), eq(cnvMessages.sendId, sendId)));
    const question = rows.find((row) => row.role === "user");
    if (!question || question.attempt === null) return null;
    const answer = rows.find((row) => row.role === "assistant");
    const later = await handle
      .select({ id: cnvMessages.id })
      .from(cnvMessages)
      .where(and(eq(cnvMessages.conversationId, conversationId), gt(cnvMessages.id, question.id), eq(cnvMessages.role, "user")))
      .limit(1);
    return {
      text: question.text,
      attempt: question.attempt,
      answer: answer ? { text: answer.text, complete: answer.complete, ref: answer.ref } : null,
      superseded: later.length > 0,
    };
  });
}

/**
 * Accepts an attempt of a send, which may then generate: stores the question if the conversation does not have it, or
 * else moves its attempt forward. Of any number of calls with the same attempt exactly one gets true. Throws like
 * `appendVisitorMessage`.
 *
 * A retry also takes back a contact notice marked since the question: the answer that showed it is about to be replaced.
 */
export async function acceptSend(input: { conversationId: string; sendId: string; attempt: number; text: string }, db?: Db): Promise<boolean> {
  const { conversationId, sendId, attempt, text } = parseRecord(acceptSchema, input, "send attempt");
  const question = { conversationId, role: "user" as const, text: visitorText(text), sendId, sendAttempt: attempt };
  const handle = db ?? getDb();
  const stored = await store(handle, conversationId, (tx) =>
    tx.insert(cnvMessages).values(question).onConflictDoNothing({ target: SEND_KEY, where: HAS_SEND }).returning(STORED),
  );
  if (stored) return true;
  return guarded(() =>
    handle.transaction(async (tx) => {
      const [accepted] = await tx
        .update(cnvMessages)
        .set({ sendAttempt: attempt })
        .where(and(eq(cnvMessages.conversationId, conversationId), eq(cnvMessages.sendId, sendId), eq(cnvMessages.role, "user"), lt(cnvMessages.sendAttempt, attempt)))
        .returning({ id: cnvMessages.id });
      if (!accepted) return false;
      await tx
        .update(cnvConversations)
        .set({ contactNoticeAt: null })
        .where(and(eq(cnvConversations.id, conversationId), sql`${cnvConversations.contactNoticeAt} >= (select m.at from cnv_messages m where m.id = ${accepted.id})`));
      return true;
    }),
  );
}
