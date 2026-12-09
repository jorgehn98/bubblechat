"use client";

import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";

import { Button } from "../controls/Button";
import type { IconName } from "../icons/Icon";

type SubmitButtonProps = {
  children: ReactNode;
  pendingLabel: ReactNode;
  icon?: IconName;
  /** "secondary" for a second form on a screen whose primary action is another (DESIGN §15: one primary); "danger" for the confirmation of a deletion. */
  variant?: "primary" | "secondary" | "danger";
  size?: "md" | "sm";
  className?: string;
  /** Not submittable yet, with the reason (read out, as Button's). */
  disabled?: boolean;
  disabledReason?: ReactNode;
};

/** A form's submit (the screen's primary by default): shows the spinner and `pendingLabel` while its form is submitting. */
export function SubmitButton({ children, pendingLabel, icon, variant = "primary", size, className, disabled, disabledReason }: SubmitButtonProps) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant} size={size} icon={icon} className={className} loading={pending} loadingLabel={pendingLabel} disabled={disabled} disabledReason={disabledReason}>
      {children}
    </Button>
  );
}
