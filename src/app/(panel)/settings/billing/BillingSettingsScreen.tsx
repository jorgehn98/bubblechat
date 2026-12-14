"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { BillingSettingsTemplate, type BillingSettingsTemplateProps } from "@/ui/templates/settings/BillingSettingsTemplate";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../../_attempts";
import type { BillingSettingsState } from "./actions";

type Props = Omit<BillingSettingsTemplateProps, "action" | "errors" | "notice" | "formKey"> & {
  action: (previous: BillingSettingsState, formData: FormData) => Promise<BillingSettingsState>;
};

export function BillingSettingsScreen({ action, values, ...template }: Props) {
  const [state, dispatch] = useFormAction(action, {});
  // A fresh mount after each result: an uncontrolled <select> would go back to what it first rendered.
  const [attempt] = useAttempts(state);
  return (
    <ResultFocus result={state}>
      <BillingSettingsTemplate
        {...template}
        formKey={attempt}
        values={state.values ?? values}
        errors={state.errors}
        notice={state.notice}
        action={dispatch}
      />
    </ResultFocus>
  );
}
