"use client";

import type { ComponentProps } from "react";

import type { FormAction } from "./form-action";
import { useFormAction } from "./use-form-action";

/**
 * A `<form>` for an action with no state of its own (a retry, a deletion, one whose result is a redirect), so that it too
 * stays on the page when it gets no answer. A form whose screen keeps the state uses `useFormAction` there.
 */
export function ActionForm({ action, ...form }: Omit<ComponentProps<"form">, "action"> & { action: FormAction }) {
  const [, dispatch] = useFormAction<null, FormData>(async (_previous, data) => {
    await action(data);
    return null;
  }, null);
  return <form {...form} action={dispatch} />;
}