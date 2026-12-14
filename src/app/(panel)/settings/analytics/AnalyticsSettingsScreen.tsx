"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { AnalyticsSettingsTemplate, type AnalyticsSettingsTemplateProps } from "@/ui/templates/settings/AnalyticsSettingsTemplate";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../../_attempts";
import type { AnalyticsSettingsState } from "./actions";

type Props = Omit<AnalyticsSettingsTemplateProps, "action" | "errors" | "notice" | "formKey"> & {
  action: (previous: AnalyticsSettingsState, formData: FormData) => Promise<AnalyticsSettingsState>;
};

export function AnalyticsSettingsScreen({ action, values, ...template }: Props) {
  const [state, dispatch] = useFormAction(action, {});
  // A fresh mount after each result, so the fields show what the result carries and not what they first rendered.
  const [attempt] = useAttempts(state);
  return (
    <ResultFocus result={state}>
      <AnalyticsSettingsTemplate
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
