"use client";

import { useActionState } from "react";

import { RetentionCard, type RetentionCardProps } from "@/ui/templates/bot/RetentionCard";

import type { RetentionState } from "./retention-actions";

type RetentionScreenProps = Omit<RetentionCardProps, "action" | "result"> & {
  action: (previous: RetentionState, formData: FormData) => Promise<RetentionState>;
};

/** The retention card with the result of its action. */
export function RetentionScreen({ action, ...card }: RetentionScreenProps) {
  const [result, dispatch] = useActionState(action, {});
  return <RetentionCard {...card} action={dispatch} result={result} />;
}
