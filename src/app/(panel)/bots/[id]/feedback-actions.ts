"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { setBotFeedbackEnabled } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";
import type { FeedbackResult } from "@/ui/templates/bot/FeedbackCard";

import { requireAdmin } from "../../_auth/access";
import { describeError } from "../../_errors";

export type FeedbackState = FeedbackResult;

/**
 * The response-feedback card's action: turns thumbs up/down on or off for a bot. The admin's alone, like the core
 * command. `botId` is bound by the page and is only an id: the core answers an unknown or malformed one with
 * NotFoundError.
 */
export async function feedbackAction(botId: unknown, _previous: FeedbackState, formData: FormData): Promise<FeedbackState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const enabled = formData.get("enabled") === "on";
  try {
    await setBotFeedbackEnabled(scope, String(botId), enabled);
  } catch (error) {
    const described = describeError(m, error);
    // A store error is not the admin's to fix: the panel's error screen shows it.
    if (described === null) throw error;
    return { enabled, notice: { tone: "danger", text: described.form ?? m.errors.generic } };
  }
  refresh();
  return { notice: { tone: "success", text: m.bots.settings.feedback.saved } };
}
