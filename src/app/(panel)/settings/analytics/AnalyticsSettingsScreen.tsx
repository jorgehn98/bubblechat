"use client";

import { useActionState } from "react";

import { AnalyticsSettingsTemplate, type AnalyticsSettingsTemplateProps } from "@/ui/templates/settings/AnalyticsSettingsTemplate";

import { useAttempts } from "../../_attempts";
import type { AnalyticsSettingsState } from "./actions";

type Props = Omit<AnalyticsSettingsTemplateProps, "action" | "errors" | "notice"> & {
  action: (previous: AnalyticsSettingsState, formData: FormData) => Promise<AnalyticsSettingsState>;
};

export function AnalyticsSettingsScreen({ action, values, ...template }: Props) {
  const [state, dispatch] = useActionState(action, {});
  // A fresh mount after each result, so the fields show what the result carries and not what they first rendered.
  const [attempt] = useAttempts(state);
  return (
    <AnalyticsSettingsTemplate
      key={attempt}
      {...template}
      values={state.values ?? values}
      errors={state.errors}
      notice={state.notice}
      action={dispatch}
    />
  );
}
