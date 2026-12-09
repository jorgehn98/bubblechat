import { conversationClient, deleteConversation as deleteFromConversations } from "@/cores/conversations";
import { forgetConversations } from "@/cores/models";
import { safeErrorCode } from "@/platform/db";
import { NotFoundError, type Scope } from "@/platform/domain";

import { noteEvent } from "./events";

/**
 * Deletes a conversation from the panel and releases its cost pointer (CNV-D9, PRV-D3). The admin may delete
 * any, a client user its own client's; an id the scope cannot see (malformed, unknown, another client's) is
 * NotFoundError and nothing is touched.
 *
 * The scope is checked first with `conversations.conversationClient`, which also sees a conversation without
 * messages (`transcript` does not, and `deleteConversation` can delete one); only then is the pointer
 * released, so the call never releases one of a conversation the scope could not delete. Then the delete. If releasing fails, the
 * conversation is not deleted, the failure is recorded as `privacy.forget_failed` (ids and a code) and the
 * error is rethrown, so the user can try again. If recording it fails too, that is logged and the original error is the one thrown.
 */
export async function deleteConversation(scope: Scope, conversationId: string): Promise<void> {
  const clientId = await conversationClient(scope, conversationId);
  if (clientId === null) throw new NotFoundError();
  try {
    await forgetConversations([conversationId]);
  } catch (error) {
    await noteEvent({ level: "error", code: "privacy.forget_failed", clientId, subjectType: "conversation", subjectId: conversationId, data: { code: safeErrorCode(error) } });
    throw error;
  }
  await deleteFromConversations(scope, conversationId);
}
