"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import type { FormAction } from "@/ui/templates/form-action";
import { RailwaySettingsTemplate, type RailwaySettingsTemplateProps } from "@/ui/templates/settings/RailwaySettingsTemplate";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../../_attempts";
import type { RailwayIntent, RailwaySettingsState } from "./actions";

type Props = Omit<RailwaySettingsTemplateProps, "actions" | "connectForm" | "projectTokenForm" | "priceErrors" | "priceValues" | "notice" | "formKey"> & {
  action: (previous: RailwaySettingsState, formData: FormData) => Promise<RailwaySettingsState>;
};

export function RailwaySettingsScreen({ action, ...template }: Props) {
  const [state, dispatch] = useFormAction(action, {});
  // A fresh mount after each result, with what it carries; the token field never has a value.
  const [attempt] = useAttempts(state);
  const run =
    (intent: RailwayIntent): FormAction =>
    (formData) => {
      formData.set("intent", intent);
      dispatch(formData);
    };
  return (
    <ResultFocus result={state}>
      <RailwaySettingsTemplate
        {...template}
        formKey={attempt}
        connectForm={state.connectForm}
        projectTokenForm={state.projectTokenForm}
        priceErrors={state.priceErrors}
        priceValues={state.priceValues}
        notice={state.notice}
        actions={{
          connect: run("connect"),
          disconnect: run("disconnect"),
          syncNow: run("sync"),
          refreshProjects: run("refresh"),
          saveProjectToken: run("token"),
          removeProjectToken: (projectId) => (formData) => {
            formData.set("projectId", projectId);
            run("removeToken")(formData);
          },
          setPrice: run("price"),
        }}
      />
    </ResultFocus>
  );
}
