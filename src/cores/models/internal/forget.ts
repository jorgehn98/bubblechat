import { inArray } from "drizzle-orm";
import { getDb, safeErrorCode } from "@/platform/db";
import { DomainError, parseInput, uuidListSchema } from "@/platform/domain";

import { mdlCalls } from "../schema";
import { ModelsStoreError } from "./errors";

/** Most conversations one call releases, the same bound as the person channels of `conversations`. */
export const MAX_FORGET_IDS = 200;

const idsSchema = uuidListSchema(MAX_FORGET_IDS);

/**
 * Releases the pointer of the model calls of these conversations (`conversation_id` to null) and keeps
 * everything else, the cost included (MDL-D11). It is for the erasure of a person or of one conversation,
 * which `privacy` orchestrates, so it takes ids and no scope. Idempotent: ids with no calls, or already
 * released, do nothing. Returns how many calls it released. A database failure is a `ModelsStoreError`, which carries only its code. The retention purge does not call it: the id
 * of a conversation that no longer exists identifies no one.
 */
export async function forgetConversations(conversationIds: readonly string[]): Promise<number> {
  const ids = parseInput(idsSchema, conversationIds);
  if (ids.length === 0) return 0;
  try {
    const released = await getDb().update(mdlCalls).set({ conversationId: null }).where(inArray(mdlCalls.conversationId, ids)).returning({ id: mdlCalls.id });
    return released.length;
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new ModelsStoreError(safeErrorCode(error));
  }
}
