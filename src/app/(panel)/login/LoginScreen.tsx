"use client";

import { useActionState } from "react";

import { LoginTemplate, type LoginTemplateProps } from "@/ui/templates/login/LoginTemplate";

import { useAttempts } from "../_attempts";
import type { LoginState } from "./actions";

type LoginScreenProps = Omit<LoginTemplateProps, "action" | "error" | "notice" | "email" | "attempt"> & {
  action: (previous: LoginState, formData: FormData) => Promise<LoginState>;
  /** One sentence for every failure; the rate limit adds its notice. */
  failure: { error: string; limited: string };
  /** The notice of a signed-in user whose access is turned off. */
  denied?: string;
};

export function LoginScreen({ action, failure, denied, ...template }: LoginScreenProps) {
  // Not `useFormAction`: React's own hook given a server action lets the form be sent before the page has started.
  const [state, formAction] = useActionState(action, {});
  const [attempt] = useAttempts(state);
  return (
    <LoginTemplate
      {...template}
      action={formAction}
      error={state.failure === undefined ? undefined : failure.error}
      notice={state.failure === "rate_limited" ? failure.limited : denied}
      email={state.email}
      attempt={attempt}
    />
  );
}