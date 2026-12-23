"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { LeadFormTemplate, type LeadFormTemplateProps } from "@/ui/templates/leads/LeadFormTemplate";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../../../_attempts";
import type { LeadFormState, WebhookTestState } from "./actions";

type LeadFormScreenProps = Omit<LeadFormTemplateProps, "action" | "testAction" | "errors" | "formError" | "notice" | "test" | "formKey"> & {
  action: (previous: LeadFormState, formData: FormData) => Promise<LeadFormState>;
  testAction: (previous: WebhookTestState, formData: FormData) => Promise<WebhookTestState>;
};

/** The contact form and webhook editor with the results of its two actions (save and test). */
export function LeadFormScreen({ action, testAction, initial, ...template }: LeadFormScreenProps) {
  const [state, save] = useFormAction(action, {});
  const [tested, test] = useFormAction(testAction, {});
  // Every save result remounts the editor's form from what the action sends back: React resets a form once
  // its action ends, which puts an uncontrolled-by-default <select> or checkbox back to what it first
  // rendered. After a refusal that would be the loss of the types and flags just typed (and a secret
  // header posted as a plain one next time); a fresh mount renders what the state says (LED-D15).
  const [attempt] = useAttempts(state);

  return (
    <ResultFocus result={state} reveal>
      <LeadFormTemplate
        {...template}
        formKey={attempt}
        initial={state.values ?? initial}
        action={save}
        testAction={test}
        errors={state.errors}
        notice={state.notice}
        test={tested.test}
      />
    </ResultFocus>
  );
}
