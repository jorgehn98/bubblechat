"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "../../controls/Button";
import type { FormAction } from "../form-action";

/**
 * The removal of the spend card. While the form is being sent, Save is no longer a submit button, so this one is what
 * Enter finds: it stays a submit button and is disabled, and then Enter does nothing.
 */
export function RemoveCapButton({ remove, children }: { remove: FormAction; children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" formAction={remove} disabled={pending}>
      {children}
    </Button>
  );
}
