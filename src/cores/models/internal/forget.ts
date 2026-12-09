import { inArray } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { isUuid, parseInput } from "@/platform/domain";

import { mdlCalls } from "../schema";

/** Most conversations one call releases, the same bound as the person channels of `conversations`. */
export const MAX_FORGET_IDS = 200;

const idsSchema = z
  .array(z.string().refine(isUuid, "invalid"), "invalid")
  .max(MAX_FORGET_IDS, "too_many")
  .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))]);

/**
 * Releases the pointer of the model calls of these conversations (`conversation_id` to null) and keeps
 * everything else, the cost included (MDL-D11). It is for the erasure of a person or of one conversation,
 * which `privacy` orchestrates, so it takes ids and no scope. Idempotent: ids with no calls, or already
 * released, do nothing. Returns how many calls it released. The retention purge does not call it: the id
 * of a conversation that no longer exists identifies no one.
 */
export async function forgetConversations(conversationIds: readonly string[]): Promise<number> {
  const ids = parseInput(idsSchema, conversationIds);
  if (ids.length === 0) return 0;
  const released = await getDb()
    .update(mdlCalls)
    .set({ conversationId: null })
    .where(inArray(mdlCalls.conversationId, ids))
    .returning({ id: mdlCalls.id });
  return released.length;
}
