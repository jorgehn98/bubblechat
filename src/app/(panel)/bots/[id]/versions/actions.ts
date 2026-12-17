"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { restoreAgentVersion } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../../_auth/access";
import { describeError } from "../../../_errors";

export type RestoreVersionState = { notice?: { tone: "success" | "danger"; text: string } };

/**
 * Restores one agent version of a bot (BOT-D16). Admin only; the ids are bound by the page and the form never carries
 * configuration. On success the page refreshes so the Agente tab and history show the restored values.
 */
export async function restoreVersionAction(
  botId: string,
  versionId: string,
  _previous: RestoreVersionState,
  _formData: FormData,
): Promise<RestoreVersionState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  try {
    const result = await restoreAgentVersion(scope, botId, versionId);
    refresh();
    return {
      notice: {
        tone: "success",
        text: result.changed ? m.bots.versions.detail.restoreSaved : m.bots.versions.detail.restoreUnchanged,
      },
    };
  } catch (error) {
    const described = describeError(m, error, []);
    if (described === null) throw error;
    return { notice: { tone: "danger", text: described.form ?? m.bots.versions.detail.restoreError } };
  }
}
