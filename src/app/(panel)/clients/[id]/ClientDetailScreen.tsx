"use client";

import { useActionState } from "react";

import { ClientDetailTemplate, type ClientDetailTemplateProps } from "@/ui/templates/client/ClientDetailTemplate";
import type { FormAction } from "@/ui/templates/form-action";

import type { ClientIntent, ClientState } from "./actions";

type ClientDetailScreenProps = Omit<
  ClientDetailTemplateProps,
  "actions" | "bots" | "newUser" | "notice" | "oneTimePassword"
> & {
  /** The one-time password intro, by what produced it; each takes `{email}`. */
  intros: { created: string; reset: string };
  renameHref: string;
  action: (previous: ClientState, formData: FormData) => Promise<ClientState>;
};

export function ClientDetailScreen({ action, intros, renameHref, texts, users, ...template }: ClientDetailScreenProps) {
  const [state, dispatch] = useActionState(action, {});
  // Each form of the template submits through the one action, tagged with its intent.
  const run =
    (intent: ClientIntent, userId?: string): FormAction =>
    (formData) => {
      formData.set("intent", intent);
      if (userId !== undefined) {
        formData.set("userId", userId);
        formData.set("email", users.find((user) => user.id === userId)?.email ?? "");
      }
      dispatch(formData);
    };
  const oneTime = state.oneTime;

  return (
    <ClientDetailTemplate
      {...template}
      texts={oneTime ? { ...texts, oneTime: { ...texts.oneTime, intro: intros[oneTime.kind] } } : texts}
      users={users}
      bots={[]}
      actions={{
        renameHref,
        archive: run("archive"),
        restore: run("restore"),
        resetPassword: (userId) => run("reset", userId),
        deactivate: (userId) => run("deactivate", userId),
        activate: (userId) => run("activate", userId),
        createUser: run("create"),
      }}
      notice={state.notice}
      oneTimePassword={oneTime && { email: oneTime.email, password: oneTime.password }}
      newUser={state.newUser}
    />
  );
}