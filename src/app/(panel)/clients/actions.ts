"use server";

import { redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { createClient, renameClient } from "@/cores/clients";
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