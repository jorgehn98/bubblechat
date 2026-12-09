"use server";

import { redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { createBot } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../_auth/access";
import { describeError } from "../_errors";

export type BotFormValues = { name: string; clientId: string; systemPrompt: string; model: string; fallbackModels: string[]; zdr: boolean };
export type BotFormState = {
  values?: BotFormValues;
  errors?: Partial<Record<"name" | "clientId" | "systemPrompt" | "model" | "fallbackModels", string>>;
  formError?: string;
};

const FIELDS = ["name", "clientId", "systemPrompt", "model", "fallbackModels"] as const;

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "");

/** Creates a bot and goes to it. The core checks the client is active; an unknown or archived one lands on the client field. */
export async function createBotAction(_previous: BotFormState, formData: FormData): Promise<BotFormState> {
  const { scope } = await requireAdmin();
  const values: BotFormValues = {
    name: text(formData, "name"),
    clientId: text(formData, "clientId"),
    systemPrompt: text(formData, "systemPrompt"),
    model: text(formData, "model"),
    // The inputs left empty are not models.
    fallbackModels: formData.getAll("fallbackModels").map(String).filter((model) => model.trim() !== ""),
    // The switch posts "on" only while it is on.
    zdr: formData.get("zdr") === "on",
  };
  let id: string;
  try {
    ({ id } = await createBot(scope, values));
  } catch (error) {
    const m = dictionary(await getLocale());
    const described = describeError(m, error, FIELDS, { client_archived: "clientId", not_found: "clientId" });
    if (described === null) throw error;
    const hasFieldErrors = Object.keys(described.fields).length > 0;
    return { values, errors: described.fields, formError: described.form ?? (hasFieldErrors ? m.bots.form.formError : undefined) };
  }
  redirect(`/bots/${id}`);
}
