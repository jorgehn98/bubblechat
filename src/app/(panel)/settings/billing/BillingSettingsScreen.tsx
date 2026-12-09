"use client";

import { useActionState } from "react";

import { BillingSettingsTemplate, type BillingSettingsTemplateProps } from "@/ui/templates/settings/BillingSettingsTemplate";

import { useAttempts } from "../../_attempts";
import type { BillingSettingsState } from "./actions";

type Props = Omit<BillingSettingsTemplateProps, "action" | "errors" | "notice"> & {
  action: (previous: BillingSettingsState, formData: FormData) => Promise<BillingSettingsState>;
};

export function BillingSettingsScreen({ action, values, ...template }: Props) {
  const [state, dispatch] = useActionState(action, {});
  // A fresh mount after each result: an uncontrolled <select> would go back to what it first rendered.
  const [attempt] = useAttempts(state);
  return (
    <BillingSettingsTemplate
      key={attempt}
      {...template}
      values={state.values ?? values}
      errors={state.errors}
      notice={state.notice}
      action={dispatch}
    />
  );
}
