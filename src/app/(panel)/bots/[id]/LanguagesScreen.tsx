"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { LanguagesCard, type LanguagesCardProps } from "@/ui/templates/bot/LanguagesCard";
import { useFormAction } from "@/ui/templates/use-form-action";

import type { LanguagesState } from "./languages-actions";

type LanguagesScreenProps = Omit<LanguagesCardProps, "action" | "result"> & {
  action: (previous: LanguagesState, formData: FormData) => Promise<LanguagesState>;
};

/** The languages card with the result of its action. */
export function LanguagesScreen({ action, ...card }: LanguagesScreenProps) {
  const [result, dispatch] = useFormAction(action, {});
  return (
    <ResultFocus result={result} own>
      <LanguagesCard {...card} action={dispatch} result={result} />
    </ResultFocus>
  );
}