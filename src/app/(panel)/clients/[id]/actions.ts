"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import {
  createClientUser,
  disableUser,
  enableUser,
  revokeClientSessions,
  setTemporaryPassword,
} from "@/cores/access";
import { archiveClient, restoreClient } from "@/cores/clients";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { describeError } from "../../_errors";

export type ClientIntent = "archive" | "restore" | "create" | "reset" | "deactivate" | "activate";

export type ClientState = {
  notice?: { tone: "success" | "danger"; text: string };
  /**
   * The temporary password, in this action's response only: never in a URL, a redirect,
   * a cookie, a log or the page's own render, so a reload loses it for good.
   */
  oneTime?: { kind: "created" | "reset"; email: string; password: string };
  newUser?: { values: { email: string; name: string }; errors: { email?: string; name?: string }; formError?: string };
};

const success = (text: string): ClientState => ({ notice: { tone: "success", text } });

/**
 * Every command of the client page. `clientId` is bound by the page and `userId` comes
 * from the form: both are only ids. The cores check them against the admin scope, and a
 * user of another client, or an unknown or malformed id, is NotFoundError.
 */
export async function clientAction(clientId: unknown, _previous: ClientState, formData: FormData): Promise<ClientState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const id = String(clientId);
  const intent = formData.get("intent");
  const user = { clientId: id, userId: String(formData.get("userId") ?? "") };
  const email = String(formData.get("email") ?? "");
  const name = String(formData.get("name") ?? "");

  let state: ClientState;
  try {
    switch (intent) {
      case "archive":
        await archiveClient(scope, id);
        // Decision 0006: getScope already denies its users; this also ends their sessions now.
        await revokeClientSessions(scope, id);
        state = success(m.clients.notices.archived);
        break;
      case "restore":
        await restoreClient(scope, id);
        // Sessions opened while it was archived must not come back to life.
        await revokeClientSessions(scope, id);
        state = success(m.clients.notices.restored);
        break;
      case "deactivate":
        await disableUser(scope, user);
        state = success(m.clients.notices.deactivated);
        break;
      case "activate":
        await enableUser(scope, user);
        state = success(m.clients.notices.activated);
        break;
      case "reset": {
        const reset = await setTemporaryPassword(scope, user);
        state = { oneTime: { kind: "reset", email: reset.email, password: reset.temporaryPassword } };
        break;
      }
      case "create": {
        const created = await createClientUser(scope, { clientId: id, email, name });
        state = { oneTime: { kind: "created", email: created.email, password: created.temporaryPassword } };
        break;
      }
      default:
        return {};
    }
  } catch (error) {
    const creating = intent === "create";
    const described = describeError(m, error, creating ? ["email", "name"] : [], { email_taken: "email" });
    if (described === null) throw error;
    if (!creating) return { notice: { tone: "danger", text: described.form ?? m.errors.generic } };
    return {
      newUser: {
        values: { email, name },
        errors: { email: described.fields.email, name: described.fields.name },
        formError: described.form,
      },
    };
  }
  // Re-renders the page (statuses, users) in this same response; the state above is not part of it.
  refresh();
  return state;
}