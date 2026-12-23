"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "../../controls/Button";
import type { FormAction } from "../form-action";

/**
 * The removal of the spend card, disabled while its form is being sent: a removal must not go out behind a save on its way.
 */
export function RemoveCapButton({ remove, children }: { remove: FormAction; children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" formAction={remove} disabled={pending}>
      {children}
    </Button>
  );
}
