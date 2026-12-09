"use client";

import { useActionState } from "react";

import { ClientDetailTemplate, type ClientDetailTemplateProps } from "@/ui/templates/client/ClientDetailTemplate";
import type { FormAction } from "@/ui/templates/form-action";

import { useAttempts } from "../../_attempts";
import type { ClientIntent, ClientState } from "./actions";

type ClientDetailScreenProps = Omit<
  ClientDetailTemplateProps,
  "actions" | "newUser" | "notice" | "oneTimePassword" | "openrouter"
> & {
  /** The account as read; the commands and the fields to fix come from the action's state. */
  openrouter: Omit<NonNullable<ClientDetailTemplateProps["openrouter"]>, "actions" | "errors" | "workspaceId">;
  /** The one-time password intro, by what produced it; each takes `{email}`. */
  intros: { created: string; reset: string };
  renameHref: string;
  action: (previous: ClientState, formData: FormData) => Promise<ClientState>;
};

export function ClientDetailScreen({ action, intros, renameHref, texts, openrouter, ...template }: ClientDetailScreenProps) {
  const [state, dispatch] = useActionState(action, {});
  // React resets a form when its action ends: a fresh mount after an OpenRouter command shows the typed
  // workspace id again, while the key field, which is never given a value, comes back empty.
  const [attempt] = useAttempts(state, (result) => result.openrouter !== undefined);
  // Each form of the template submits through the one action, tagged with its intent.
  const run =
    (intent: ClientIntent, userId?: string): FormAction =>
    (formData) => {
      formData.set("intent", intent);
      if (userId !== undefined) formData.set("userId", userId);
      dispatch(formData);
    };
  const oneTime = state.oneTime;

  return (
    <ClientDetailTemplate
      key={attempt}
      {...template}
      texts={oneTime ? { ...texts, oneTime: { ...texts.oneTime, intro: intros[oneTime.kind] } } : texts}
      actions={{
        renameHref,
        archive: run("archive"),
        restore: run("restore"),
        resetPassword: (userId) => run("reset", userId),
        deactivate: (userId) => run("deactivate", userId),
        activate: (userId) => run("activate", userId),
        createUser: run("create"),
      }}
      openrouter={{
        ...openrouter,
        actions: {
          retry: run("or-retry"),
          create: run("or-retry"),
          enable: run("or-enable"),
          useWorkspace: run("or-workspace"),
          pasteKey: run("or-key"),
        },
        errors: state.openrouter?.errors,
        workspaceId: state.openrouter?.workspaceId,
      }}
      notice={state.notice}
      oneTimePassword={oneTime && { email: oneTime.email, password: oneTime.password }}
      newUser={state.newUser}
    />
  );
}