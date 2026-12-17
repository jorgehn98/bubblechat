"use client";

import type { ComponentProps } from "react";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { AgentVersionDetailTemplate } from "@/ui/templates/bot/AgentVersionDetailTemplate";
import { useFormAction } from "@/ui/templates/use-form-action";

import type { RestoreVersionState } from "../actions";

type VersionDetailScreenProps = Omit<ComponentProps<typeof AgentVersionDetailTemplate>, "restoreAction" | "notice"> & {
  action: (previous: RestoreVersionState, formData: FormData) => Promise<RestoreVersionState>;
};

/** The version detail with its restore confirmation and result notice. */
export function VersionDetailScreen({ action, ...template }: VersionDetailScreenProps) {
  const [state, dispatch] = useFormAction(action, {});
  const confirm = (formData: FormData) => {
    dispatch(formData);
  };
  return (
    <ResultFocus result={state} own>
      <AgentVersionDetailTemplate {...template} notice={state.notice} restoreAction={template.matchesCurrent ? undefined : confirm} />
    </ResultFocus>
  );
}
