"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { changeOwnPassword } from "@/cores/access";
import { dictionary } from "@/platform/i18n";

import { describeError } from "../_errors";
import { currentScope } from "../_auth/access";

export type PasswordState = { errors?: { current?: string; next?: string; confirm?: string }; formError?: string };

/**
 * Changes the caller's own password, also while a temporary one must be changed (no
 * requireScope, which would send that user back here). changeOwnPassword checks the
 * session itself, counts wrong current passwords and sets the new session cookie.
 */
export async function changePasswordAction(_previous: PasswordState, formData: FormData): Promise<PasswordState> {
  const result = await currentScope();
  if (result.status === "anonymous") redirect("/login");
  if (result.status === "denied") redirect("/login?denied=1");
  const m = dictionary(await getLocale());
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");
  if (next !== String(formData.get("confirm") ?? "")) return { errors: { confirm: m.password.mismatch } };
  try {
    await changeOwnPassword(await headers(), { currentPassword: current, newPassword: next });
  } catch (error) {
    const described = describeError(m, error, ["currentPassword", "newPassword"]);
    if (described === null) throw error;
    return {
      errors: { current: described.fields.currentPassword, next: described.fields.newPassword },
      formError: described.form,
    };
  }
  redirect("/");
}