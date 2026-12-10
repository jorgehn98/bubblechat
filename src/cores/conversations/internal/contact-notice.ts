import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Db } from "@/platform/db";
import { NotFoundError } from "@/platform/domain";
import { parseRecord } from "@/platform/events/codes";

import { cnvConversations } from "../schema";
import { guarded } from "./errors";

const conversationSchema = z.uuid();

/**
 * Marks that the contact notice is being shown in this conversation, atomically: of any number of
 * concurrent calls exactly one gets `firstTime: true`, the one that must put the notice in front of the
 * visitor. A later call, in this turn or another, gets `false` and does not move the date. An unknown
 * (or deleted) conversation is `NotFoundError`: it must not read as "shown before".
 */
export async function markContactNotice(conversationId: string, db?: Db): Promise<{ firstTime: boolean }> {
  const id = parseRecord(conversationSchema, conversationId, "conversation id");
  return guarded(async () => {
    const store = db ?? getDb();
    const marked = await store
      .update(cnvConversations)
      .set({ contactNoticeAt: sql`now()` })
      .where(and(eq(cnvConversations.id, id), isNull(cnvConversations.contactNoticeAt)))
      .returning({ id: cnvConversations.id });
    if (marked.length > 0) return { firstTime: true };
    const [existing] = await store.select({ id: cnvConversations.id }).from(cnvConversations).where(eq(cnvConversations.id, id));
    if (!existing) throw new NotFoundError();
    return { firstTime: false };
  });
}

/** When the contact notice was first shown in a conversation, or null if it has not been (or the conversation does not exist). */
export async function contactNoticeShown(conversationId: string, db?: Db): Promise<Date | null> {
  const id = parseRecord(conversationSchema, conversationId, "conversation id");
  const [row] = await guarded(() =>
    (db ?? getDb()).select({ at: cnvConversations.contactNoticeAt }).from(cnvConversations).where(eq(cnvConversations.id, id)),
  );
  return row?.at ?? null;
}
