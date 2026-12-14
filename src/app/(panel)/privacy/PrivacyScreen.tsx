"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { PrivacyTemplate, type PrivacyTemplateProps } from "@/ui/templates/privacy/PrivacyTemplate";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../_attempts";
import type { PrivacyState } from "./actions";

type PrivacyScreenProps = Omit<PrivacyTemplateProps, "action" | "values" | "errors" | "formError" | "results" | "resultsKey" | "formKey" | "report"> & {
  action: (previous: PrivacyState, formData: FormData) => Promise<PrivacyState>;
};

/** The privacy template with the state of its action: the search, its candidates and the erasure report. */
export function PrivacyScreen({ action, ...template }: PrivacyScreenProps) {
  const [state, dispatch] = useFormAction(action, {});
  const [formKey] = useAttempts(state);
  // A refused erasure answers with the same candidates and the same `searchId`: the selection is kept; a new search empties it.
  const [resultsKey] = useAttempts(state.searchId, (searchId) => searchId !== undefined);
  return (
    <ResultFocus result={state}>
      <PrivacyTemplate
        {...template}
        action={dispatch}
        values={state.values ?? { kind: "email", value: "" }}
        errors={state.errors}
        formError={state.formError}
        results={state.results}
        resultsKey={resultsKey}
        formKey={formKey}
        report={state.report}
      />
    </ResultFocus>
  );
}
