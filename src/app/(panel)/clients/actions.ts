"use server";

import { redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { createClient, renameClient } from "@/cores/clients";
import { provisionClientAccount } from "@/cores/models";
import { safeErrorCode } from "@/platform/db";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../_auth/access";
import { describeError } from "../_errors";

export type ClientFormState = { values?: { name?: string }; errors?: { name?: string }; formError?: string };

async function failure(error: unknown, name: string): Promise<ClientFormState> {
  const m = dictionary(await getLocale());
  const described = describeError(m, error, ["name"], { name_taken: "name" });
  if (described === null) throw error;
  return { values: { name }, errors: { name: described.fields.name }, formError: described.form };
}

export async function createClientAction(_previous: ClientFormState, formData: FormData): Promise<ClientFormState> {
  const { scope } = await requireAdmin();
  const name = String(formData.get("name") ?? "");
  let id: string;
  try {
    ({ id } = await createClient(scope, { name }));
  } catch (error) {
    return failure(error, name);
  }
  // The OpenRouter account is a second step: it queues the job that creates the workspace and key, and
  // whatever goes wrong there neither undoes nor holds back the client. Its card shows the state.
  try {
    await provisionClientAccount(scope, { clientId: id, clientName: name });
  } catch (error) {
    console.error(`The OpenRouter account of a new client could not be started: ${safeErrorCode(error)}`);
  }
  redirect(`/clients/${id}`);
}

/** `id` is bound by the page; renameClient answers an unknown or malformed one with NotFoundError. */
export async function renameClientAction(id: unknown, _previous: ClientFormState, formData: FormData): Promise<ClientFormState> {
  const { scope } = await requireAdmin();
  const name = String(formData.get("name") ?? "");
  try {
    await renameClient(scope, String(id), { name });
  } catch (error) {
    return failure(error, name);
  }
  redirect(`/clients/${String(id)}`);
}