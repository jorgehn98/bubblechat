"use client";

import { useActionState } from "react";

import { ClientFormTemplate, type ClientFormTemplateProps } from "@/ui/templates/clients/ClientFormTemplate";

import type { ClientFormState } from "./actions";

type ClientFormScreenProps = Omit<ClientFormTemplateProps, "action" | "errors" | "formError" | "showCoat"> & {
  action: (previous: ClientFormState, formData: FormData) => Promise<ClientFormState>;
};

/** New client and rename: the name only (clients have no coat of their own yet). */
export function ClientFormScreen({ action, values, ...template }: ClientFormScreenProps) {
  const [state, formAction] = useActionState(action, {});
  return (
    <ClientFormTemplate
      {...template}
      action={formAction}
      values={state.values ?? values}
      errors={state.errors}
      formError={state.formError}
      showCoat={false}
    />
  );
}