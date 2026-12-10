"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { deleteLead, getLead, resendLead } from "@/cores/leads";
import { ConflictError, NotFoundError } from "@/platform/domain";

import { requireScope } from "../_auth/access";

/**
 * Deletes the contact the page bound, and goes back to the list it came from. The id comes bound
 * from the page but is still only a request value: the lead is read through the scope first, so a
 * malformed, unknown or another client's id is the same 404, and the redirect names the bot the
 * lead really belongs to.
 */
export async function deleteContactAction(leadId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireScope();
  const lead = await getLead(scope, String(leadId));
  if (lead === null) notFound();
  try {
    await deleteLead(scope, lead.id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  const list = scope.kind === "admin" ? `/bots/${lead.botId}/contacts` : "/contacts";
  revalidatePath(list);
  redirect(list);
}

/**
 * Queues a failed contact's delivery again and goes back to it with what came of it (`?resend=`). The
 * bound id is still only a request value: `resendLead` checks it against the session's scope, so a
 * malformed, unknown or another client's id is the same 404.
 */
export async function resendContactAction(leadId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireScope();
  const id = String(leadId);
  let outcome = "queued";
  try {
    await resendLead(scope, id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (!(error instanceof ConflictError)) throw error;
    outcome = error.code;
  }
  revalidatePath(`/contacts/${id}`);
  redirect(`/contacts/${id}?resend=${outcome}`);
}
