"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { setBotLanguages } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";
import type { LanguagesResult } from "@/ui/templates/bot/LanguagesCard";

import { requireAdmin } from "../../_auth/access";
import { describeError } from "../../_errors";

export type LanguagesState = LanguagesResult;

/**
 * The languages card's action: saves the visitor languages the bot offers and its default (BOT-D14). The admin's
 * alone, like the core command. A refusal comes back with what was sent and the error of each field, so the card keeps
 * what was ticked. `botId` is bound by the page and is only an id: the core answers an unknown or malformed one with
 * NotFoundError.
 */
export async function languagesAction(botId: unknown, _previous: LanguagesState, formData: FormData): Promise<LanguagesState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const typed = {
    languages: formData.getAll("languages").filter((value) => typeof value === "string"),
    defaultLanguage: String(formData.get("defaultLanguage") ?? ""),
  };
  try {
    await setBotLanguages(scope, String(botId), typed);
  } catch (error) {
    const described = describeError(m, error, ["languages", "defaultLanguage"]);
    // A store error is not the admin's to fix: the panel's error screen shows it.
    if (described === null) throw error;
    return {
      typed,
      errors: described.fields,
      ...(described.form === undefined ? {} : { notice: { tone: "danger" as const, text: described.form } }),
    };
  }
  // Re-renders the page (and the appearance editors' tabs) with the stored languages in this same response.
  refresh();
  return { notice: { tone: "success", text: m.bots.settings.languages.saved } };
}