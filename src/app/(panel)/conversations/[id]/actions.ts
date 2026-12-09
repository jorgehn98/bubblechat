"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { ConversationsStoreError } from "@/cores/conversations";
import { ModelsStoreError } from "@/cores/models";
import { deleteConversation } from "@/crosscut/privacy";
import { safeErrorCode } from "@/platform/db";
import { NotFoundError } from "@/platform/domain";

import { requireScope } from "../../_auth/access";

/**
 * Deletes the conversation the page bound. Whoever can read a conversation can delete it
 * (the admin any, a client user its client's). The id comes bound from the page but it
 * is still only a request value: `privacy` checks it against the scope, and a malformed,
 * unknown or another client's id is the same NotFoundError. It also releases the conversation's cost
 * pointer before deleting it (PRV-D3).
 */
export async function deleteConversationAction(conversationId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireScope();
  let missing = false;
  try {
    await deleteConversation(scope, String(conversationId));
  } catch (error) {
    if (error instanceof NotFoundError) missing = true;
    // Releasing the cost pointer (models) or deleting (conversations) failed: either error carries only its code.
    else if (error instanceof ConversationsStoreError || error instanceof ModelsStoreError) {
      console.error(`Deleting a conversation failed: ${safeErrorCode(error)}`);
      // Not the store error itself: the error boundary shows its generic screen.
      throw new Error("The conversation could not be deleted", { cause: error });
    } else throw error;
  }
  // notFound and redirect throw, so they stay out of the try block.
  if (missing) notFound();
  revalidatePath("/conversations");
  redirect("/conversations");
}
