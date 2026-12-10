"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { deleteDocument } from "@/cores/knowledge";
import { isUuid, NotFoundError } from "@/platform/domain";

import { requireScope } from "../../../_auth/access";
import { documentsHref } from "../../_view";

/**
 * Deletes the document the detail page bound and goes back to its bot's list. Both ids come
 * from the page but are request values: the core checks the document against the scope, and
 * the bot id only builds a path on this panel after it passes isUuid.
 */
export async function deleteAndReturnAction(documentId: unknown, botId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireScope();
  const id = String(documentId);
  const bot = String(botId);
  if (!isUuid(id) || !isUuid(bot)) notFound();
  try {
    await deleteDocument(scope, id);
  } catch (error) {
    // Already gone: the list is where the user wanted to end up.
    if (!(error instanceof NotFoundError)) throw error;
  }
  revalidatePath("/knowledge");
  redirect(documentsHref(bot));
}
