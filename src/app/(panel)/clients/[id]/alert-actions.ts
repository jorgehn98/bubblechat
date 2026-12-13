"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { createAlertKey, regenerateAlertKey, revokeAlertKey } from "@/cores/alerts";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { describeError } from "../../_errors";

export type AlertKeyIntent = "create" | "regenerate" | "revoke";

export type AlertKeyState = {
  notice?: { tone: "success" | "danger"; text: string };
  /**
   * The new key, in this action's response only: never in a URL, a redirect, a cookie, a log or the page's own
   * render, so a reload loses it for good. The screen does not send a result back, so it does not travel again.
   */
  key?: string;
};

/**
 * The commands of a client's Alerts tab. `clientId` is bound by the page and is only an id: the core checks it
 * (admin scope, the client exists, the key's state) and audits without values.
 */
export async function alertKeyAction(clientId: unknown, formData: FormData): Promise<AlertKeyState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const id = String(clientId);
  let state: AlertKeyState;
  try {
    switch (formData.get("intent")) {
      case "create":
        state = { key: (await createAlertKey(scope, id)).key };
        break;
      case "regenerate":
        state = { key: (await regenerateAlertKey(scope, id)).key };
        break;
      case "revoke":
        await revokeAlertKey(scope, id);
        state = { notice: { tone: "success", text: m.clients.alerts.notices.revoked } };
        break;
      default:
        return {};
    }
  } catch (error) {
    const described = describeError(m, error);
    if (described === null) throw error;
    // The page that sent this is stale (another tab created, regenerated or revoked the key): read it again.
    refresh();
    return { notice: { tone: "danger", text: described.form ?? m.errors.generic } };
  }
  refresh();
  return state;
}