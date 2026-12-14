"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { ClientFormTemplate, type ClientFormTemplateProps } from "@/ui/templates/clients/ClientFormTemplate";
import { useFormAction } from "@/ui/templates/use-form-action";

import type { ClientFormState } from "./actions";

type ClientFormScreenProps = Omit<ClientFormTemplateProps, "action" | "errors" | "formError" | "showCoat"> & {
  action: (previous: ClientFormState, formData: FormData) => Promise<ClientFormState>;
};

/** New client and rename: the name only (clients have no coat of their own yet). */
export function ClientFormScreen({ action, values, ...template }: ClientFormScreenProps) {
  const [state, formAction] = useFormAction(action, {});
  return (
    <ResultFocus result={state}>
      <ClientFormTemplate
        {...template}
        action={formAction}
        values={state.values ?? values}
        errors={state.errors}
        formError={state.formError}
        showCoat={false}
      />
    </ResultFocus>
  );
}