import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { parseInput } from "@/platform/domain";

import { cnvMessages } from "../schema";
import { guarded } from "./errors";
import { FEEDBACK_VALUES, MESSAGE_REF_PATTERN, type FeedbackValue } from "./rules";

const schema = z.strictObject({
  conversationId: z.uuid("invalid"),
  ref: z.string("invalid").regex(MESSAGE_REF_PATTERN, "invalid"),
  value: z.enum(FEEDBACK_VALUES, "invalid").nullable(),
});

export type MessageFeedbackInput = z.input<typeof schema>;

/**
 * Sets or clears the visitor's rating of one assistant message of a conversation. The message is found by its
 * opaque ref inside that conversation, never by the global id, and only an assistant message can be rated. Returns
 * false when no such message exists (another conversation, a visitor message or an unknown ref), without telling
 * them apart. Setting the same value again changes nothing and does not move feedback_at; null clears both fields.
 * A database failure is a ConversationsStoreError with only its code.
 */
export async function setMessageFeedback(input: MessageFeedbackInput): Promise<boolean> {
  const { conversationId, ref, value } = parseInput(schema, input);
  const feedbackAt =
    value === null
      ? null
      : sql`case when ${cnvMessages.feedback} is distinct from ${value} then now() else ${cnvMessages.feedbackAt} end`;
  const updated = await guarded(() =>
    getDb()
      .update(cnvMessages)
      .set({ feedback: value, feedbackAt })
      .where(and(eq(cnvMessages.conversationId, conversationId), eq(cnvMessages.ref, ref), eq(cnvMessages.role, "assistant")))
      .returning({ id: cnvMessages.id }),
  );
  return updated.length > 0;
}

export type { FeedbackValue };
