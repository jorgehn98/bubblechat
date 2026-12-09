"use client";

import { useActionState } from "react";

import { LeadFormTemplate, type LeadFormTemplateProps } from "@/ui/templates/leads/LeadFormTemplate";

import { useAttempts } from "../../../_attempts";
import type { LeadFormState, WebhookTestState } from "./actions";

type LeadFormScreenProps = Omit<LeadFormTemplateProps, "action" | "testAction" | "errors" | "formError" | "notice" | "test"> & {
  action: (previous: LeadFormState, formData: FormData) => Promise<LeadFormState>;
  testAction: (previous: WebhookTestState, formData: FormData) => Promise<WebhookTestState>;
};

/** The contact form and webhook editor with the results of its two actions (save and test). */
export function LeadFormScreen({ action, testAction, initial, ...template }: LeadFormScreenProps) {
  const [state, save] = useActionState(action, {});
  const [tested, test] = useActionState(testAction, {});
  // A save remounts the editor with what the server now holds (a replaced secret is then "saved"). A refusal does
  // not: the rows keep what was typed, secrets included, and only the plain inputs go back to what was posted.
  const [attempt] = useAttempts(state, (result) => result.notice?.tone === "success");

  return (
    <LeadFormTemplate
      key={attempt}
      {...template}
      initial={{ ...initial, ...state.values, webhook: { ...initial.webhook, ...state.values?.webhook } }}
      action={save}
      testAction={test}
      errors={state.errors}
      notice={state.notice}
      test={tested.test}
    />
  );
}
