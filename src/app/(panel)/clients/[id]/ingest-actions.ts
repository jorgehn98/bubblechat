"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { createIngestKey, regenerateIngestKey, revokeIngestKey } from "@/cores/ingest";
import { ConflictError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { describeError } from "../../_errors";

export type IngestKeyIntent = "create" | "regenerate" | "revoke";

export type IngestKeyState = {
  notice?: { tone: "success" | "danger"; text: string };
  /**
   * The new key, in this action's response only: never in a URL, a redirect, a cookie, a log or the page's own
   * render, so a reload loses it for good. The screen does not send a result back, so it does not travel again.
   */
  key?: string;
};

/**
 * The commands of a client's API tab. `clientId` is bound by the page and is only an id: the core checks it
 * (admin scope, the client exists, the key's state) and audits without values.
 */
export async function ingestKeyAction(clientId: unknown, formData: FormData): Promise<IngestKeyState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const id = String(clientId);
  let state: IngestKeyState;
  try {
    switch (formData.get("intent")) {
      case "create":
        state = { key: (await createIngestKey(scope, id)).key };
        break;
      case "regenerate":
        state = { key: (await regenerateIngestKey(scope, id)).key };
        break;
      case "revoke":
        await revokeIngestKey(scope, id);
        state = { notice: { tone: "success", text: m.clients.ingest.notices.revoked } };
        break;
      default:
        return {};
    }
  } catch (error) {
    const described = describeError(m, error);
    if (described === null) throw error;
    // The page that sent this is stale (another tab created, regenerated or revoked the key): read it again.
    refresh();
    const keyExists = error instanceof ConflictError && error.code === "key_exists";
    return { notice: { tone: "danger", text: keyExists ? m.clients.ingest.notices.keyExists : (described.form ?? m.errors.generic) } };
  }
  refresh();
  return state;
}
