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

/** A result of the action and the command it answers. */
type Result = RailwaySettingsState & { intent?: FormDataEntryValue | null };

export function RailwaySettingsScreen({ action, ...template }: Props) {
  // A refused workspace or price stays in its form while the other commands answer, without its error: it is not this
  // result's, and the focus would go to it.
  const [state, dispatch] = useFormAction<Result, FormData>(async (previous, formData) => {
    const intent = formData.get("intent");
    const { connectForm, priceValues } = previous;
    return {
      ...(intent !== "connect" && connectForm && { connectForm: { workspaceId: connectForm.workspaceId } }),
      ...(intent !== "price" && priceValues && { priceValues }),
      ...(await action(previous, formData)),
      intent,
    };
  }, {});
  // A fresh mount of a form after each result of its own, with what it carries; the token fields never have a value. The
  // results of the other commands leave alone what is typed in it.
  const [token] = useAttempts(state, (result) => result.intent === "token");
  const [connect] = useAttempts(state, (result) => result.intent === "connect");
  const [price] = useAttempts(state, (result) => result.intent === "price");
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
        formKey={{ token, connect, price }}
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
