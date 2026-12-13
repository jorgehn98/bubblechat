"use server";

import { notFound, redirect } from "next/navigation";

import { deleteAlert } from "@/cores/alerts";
import { NotFoundError } from "@/platform/domain";

import { requireAdmin } from "../../../_auth/access";
import { ALERTS_HREF } from "./_view";

/**
 * Deletes the alert the page bound. Admin only; the id is only a request value, which the core checks. An alert
 * that is already gone (another tab, the purge) is the 404 of a missing page.
 */
export async function deleteAlertAction(alertId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireAdmin();
  let missing = false;
  try {
    await deleteAlert(scope, String(alertId));
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    missing = true;
  }
  // notFound and redirect throw, so they stay out of the try block.
  if (missing) notFound();
  redirect(ALERTS_HREF);
}