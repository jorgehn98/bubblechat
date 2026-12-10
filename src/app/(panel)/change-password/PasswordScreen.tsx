"use client";

import { useActionState } from "react";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { PasswordChangeTemplate, type PasswordChangeTemplateProps } from "@/ui/templates/password/PasswordChangeTemplate";

import type { PasswordState } from "./actions";

type PasswordScreenProps = Omit<PasswordChangeTemplateProps, "action" | "errors" | "formError"> & {
  action: (previous: PasswordState, formData: FormData) => Promise<PasswordState>;
};

export function PasswordScreen({ action, ...template }: PasswordScreenProps) {
  const [state, formAction] = useActionState(action, {});
  return (
    <ResultFocus result={state}>
      <PasswordChangeTemplate {...template} action={formAction} errors={state.errors} formError={state.formError} />
    </ResultFocus>
  );
}