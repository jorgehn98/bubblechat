"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { BotFormTemplate, type BotFormTemplateProps } from "@/ui/templates/bot/BotFormTemplate";
import { useFormAction } from "@/ui/templates/use-form-action";

import { useAttempts } from "../_attempts";
import type { BotFormState } from "./actions";

type BotFormScreenProps = Omit<BotFormTemplateProps, "action" | "errors" | "formError"> & {
  action: (previous: BotFormState, formData: FormData) => Promise<BotFormState>;
};

/** The new-bot form: after a failed attempt it keeps what was typed and says which field to fix. */
export function BotFormScreen({ action, values, ...template }: BotFormScreenProps) {
  const [state, formAction] = useFormAction(action, {});
  const [attempt] = useAttempts(state);
  return (
    <ResultFocus result={state}>
      <BotFormTemplate key={attempt} {...template} action={formAction} values={state.values ?? values} errors={state.errors} formError={state.formError} />
    </ResultFocus>
  );
}
