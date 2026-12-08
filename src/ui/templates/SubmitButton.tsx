"use client";

import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";

import { Button } from "../controls/Button";

/** The screen's primary submit: shows the spinner and `pendingLabel` while its form is submitting. */
export function SubmitButton({ children, pendingLabel }: { children: ReactNode; pendingLabel: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="primary" loading={pending} loadingLabel={pendingLabel}>
      {children}
    </Button>
  );
}
