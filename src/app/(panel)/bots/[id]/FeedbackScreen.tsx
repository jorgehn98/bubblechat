"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { FeedbackCard, type FeedbackCardProps } from "@/ui/templates/bot/FeedbackCard";
import { useFormAction } from "@/ui/templates/use-form-action";

import type { FeedbackState } from "./feedback-actions";

type FeedbackScreenProps = Omit<FeedbackCardProps, "action" | "result"> & {
  action: (previous: FeedbackState, formData: FormData) => Promise<FeedbackState>;
};

/** The response-feedback card with the result of its action. */
export function FeedbackScreen({ action, ...card }: FeedbackScreenProps) {
  const [result, dispatch] = useFormAction(action, {});
  return (
    <ResultFocus result={result} own>
      <FeedbackCard {...card} action={dispatch} result={result} />
    </ResultFocus>
  );
}
