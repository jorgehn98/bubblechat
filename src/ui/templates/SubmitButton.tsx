"use client";

import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";

import { Button } from "../controls/Button";
import type { IconName } from "../icons/Icon";

type SubmitButtonProps = {
  children: ReactNode;
  pendingLabel: ReactNode;
  icon?: IconName;
  className?: string;
};

/** The screen's primary submit: shows the spinner and `pendingLabel` while its form is submitting. */
export function SubmitButton({ children, pendingLabel, icon, className }: SubmitButtonProps) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="primary" icon={icon} className={className} loading={pending} loadingLabel={pendingLabel}>
      {children}
    </Button>
  );
}
