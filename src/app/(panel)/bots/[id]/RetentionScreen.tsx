"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { RetentionCard, type RetentionCardProps } from "@/ui/templates/bot/RetentionCard";
import { useFormAction } from "@/ui/templates/use-form-action";

import type { RetentionState } from "./retention-actions";

type RetentionScreenProps = Omit<RetentionCardProps, "action" | "result"> & {
  action: (previous: RetentionState, formData: FormData) => Promise<RetentionState>;
};

/** The retention card with the result of its action. */
export function RetentionScreen({ action, ...card }: RetentionScreenProps) {
  const [result, dispatch] = useFormAction(action, {});
  return (
    <ResultFocus result={result} own>
      <RetentionCard {...card} action={dispatch} result={result} />
    </ResultFocus>
  );
}
