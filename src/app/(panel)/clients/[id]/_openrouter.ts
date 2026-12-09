import type { ClientAccount } from "@/cores/models";
import type { Messages } from "@/platform/i18n";
import type { OpenRouterCardProps } from "@/ui/templates/client/OpenRouterCard";

/** The sentence of an account's error code; a code this panel does not know is said generically and shown as it is beside it. */
export function accountErrorText(m: Messages, code: string): string {
  const { errors, unknownError } = m.clients.openrouter;
  return Object.hasOwn(errors, code) ? errors[code as keyof typeof errors] : unknownError;
}

/** What the OpenRouter card shows of a client's account. Nothing here can carry the key: the core never returns it. */
export function accountView(m: Messages, account: ClientAccount): Omit<OpenRouterCardProps, "actions" | "texts" | "errors" | "workspaceId" | "clientActive"> {
  const workspace = [account.workspaceSlug, account.workspaceId].filter((part) => part !== null).join(" · ");
  return {
    source: account.source,
    status: account.status,
    workspace: workspace === "" ? null : workspace,
    keyLabel: account.keyLabel,
    error: account.lastErrorCode === null ? null : { text: accountErrorText(m, account.lastErrorCode), code: account.lastErrorCode },
    managementAvailable: account.managementAvailable,
  };
}
