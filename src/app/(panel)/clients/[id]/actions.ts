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
import { archiveClient, getClient, restoreClient } from "@/cores/clients";
import { provisionClientAccount, setClientKeyEnabled, setManualKey } from "@/cores/models";
import { safeErrorCode } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { describeError } from "../../_errors";

export type ClientIntent =
  | "archive"
  | "restore"
  | "create"
  | "reset"
  | "deactivate"
  | "activate"
  | "or-retry"
  | "or-workspace"
  | "or-key"
  | "or-enable";

export type ClientState = {
  notice?: { tone: "success" | "danger"; text: string };
  /**
   * The temporary password, in this action's response only: never in a URL, a redirect,
   * a cookie, a log or the page's own render, so a reload loses it for good.
   */
  oneTime?: { kind: "created" | "reset"; email: string; password: string };
  newUser?: { values: { email: string; name: string }; errors: { email?: string; name?: string }; formError?: string };
  /**
   * After a refused OpenRouter command: the field to fix and, for the workspace, what was typed. The pasted
   * key is never here: it is not echoed back, so the field comes back empty.
   */
  openrouter?: { errors: { workspaceId?: string; key?: string }; workspaceId?: string };
};

const success = (text: string): ClientState => ({ notice: { tone: "success", text } });

/**
 * Switches the client's OpenRouter key off or on after the client was archived or restored. It never throws for
 * what OpenRouter does; this also keeps a database failure from hiding that the client itself already changed.
 */
async function keyEnabled(scope: Scope, clientId: string, enabled: boolean): Promise<boolean> {
  try {
    return (await setClientKeyEnabled(scope, { clientId, enabled })).ok;
  } catch (error) {
    console.error(`The OpenRouter key of a client could not be switched ${enabled ? "on" : "off"}: ${safeErrorCode(error)}`);
    return false;
  }
}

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
        // The key goes first: if ending the sessions fails, the client is archived and its key must be off anyway.
        const keyOff = await keyEnabled(scope, id, false);
        // Decision 0006: getScope already denies its users; this also ends their sessions now.
        await revokeClientSessions(scope, id);
        state = success(keyOff ? m.clients.notices.archived : `${m.clients.notices.archived} ${m.clients.notices.keyNotSwitchedOff}`);
        break;
      case "restore":
        await restoreClient(scope, id);
        const keyOn = await keyEnabled(scope, id, true);
        // Sessions opened while it was archived must not come back to life.
        await revokeClientSessions(scope, id);
        state = success(keyOn ? m.clients.notices.restored : `${m.clients.notices.restored} ${m.clients.notices.keyNotSwitchedOn}`);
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
      case "or-retry":
      case "or-workspace": {
        const client = await getClient(scope, id);
        if (client === null) {
          state = { notice: { tone: "danger", text: m.errors.notFound } };
          break;
        }
        // The retry is also the first creation of a client that has no account: the same command.
        const { queued } = await provisionClientAccount(scope, {
          clientId: id,
          clientName: client.name,
          ...(intent === "or-workspace" ? { workspaceId: String(formData.get("workspaceId") ?? "") } : {}),
        });
        state = queued ? success(m.clients.openrouter.notices.queued) : { notice: { tone: "danger", text: m.clients.openrouter.notices.notQueued } };
        break;
      }
      case "or-key":
        if ((await getClient(scope, id)) === null) {
          state = { notice: { tone: "danger", text: m.errors.notFound } };
          break;
        }
        await setManualKey(scope, { clientId: id, key: String(formData.get("key") ?? "") });
        state = success(m.clients.openrouter.notices.keySaved);
        break;
      case "or-enable":
        if ((await getClient(scope, id)) === null) {
          state = { notice: { tone: "danger", text: m.errors.notFound } };
          break;
        }
        state = (await keyEnabled(scope, id, true))
          ? success(m.clients.openrouter.notices.enabled)
          : { notice: { tone: "danger", text: m.clients.openrouter.notices.enableFailed } };
        break;
      default:
        return {};
    }
  } catch (error) {
    if (intent === "or-workspace" || intent === "or-key") {
      const described = describeError(m, error, ["workspaceId", "key"]);
      if (described === null) throw error;
      return {
        ...(described.form === undefined ? {} : { notice: { tone: "danger" as const, text: described.form } }),
        openrouter: {
          errors: { workspaceId: described.fields.workspaceId, key: described.fields.key },
          ...(intent === "or-workspace" ? { workspaceId: String(formData.get("workspaceId") ?? "") } : {}),
        },
      };
    }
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