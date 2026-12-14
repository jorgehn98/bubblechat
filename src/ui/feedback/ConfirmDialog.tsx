"use client";

import { useId, useRef } from "react";
import type { ReactNode } from "react";

import { Button } from "../controls/Button";
import type { IconName } from "../icons/Icon";
import type { FormAction } from "../templates/form-action";
import styles from "./dialog.module.css";
import { useFocusAfterRemoval } from "./focus-after-removal";
import { ActionForm } from "../templates/ActionForm";

type ConfirmDialogProps = {
  trigger: { label: ReactNode; variant?: "secondary" | "danger"; icon?: IconName; size?: "md" | "sm" };
  title: ReactNode;
  /** What will happen, including what cannot be undone. */
  description: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel: ReactNode;
  /** Confirms with the danger button. */
  destructive?: boolean;
  /** Client callback on confirm. */
  onConfirm?: () => void;
  /** Or a Server Function submitted on confirm. */
  action?: FormAction;
};

/**
 * Native modal `<dialog>`: Escape closes it, focus starts on cancel and
 * returns to the trigger. When what was confirmed removes the trigger, focus
 * moves to the heading of its block.
 */
export function ConfirmDialog({
  trigger,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = false,
  onConfirm,
  action,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const close = () => dialogRef.current?.close();
  const confirmVariant = destructive ? "danger" : "primary";

  useFocusAfterRemoval(triggerRef, dialogRef);

  return (
    <>
      <Button
        ref={triggerRef}
        variant={trigger.variant ?? "secondary"}
        size={trigger.size}
        icon={trigger.icon}
        aria-haspopup="dialog"
        onClick={() => {
          dialogRef.current?.showModal();
          // React does not render the autofocus attribute, so focus cancel ourselves.
          cancelRef.current?.focus();
        }}
      >
        {trigger.label}
      </Button>
      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onClose={() => triggerRef.current?.focus()}
      >
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        <p id={descriptionId} className={styles.description}>
          {description}
        </p>
        <div className={styles.actions}>
          <Button ref={cancelRef} variant="secondary" onClick={close}>
            {cancelLabel}
          </Button>
          {action === undefined ? (
            <Button
              variant={confirmVariant}
              onClick={() => {
                onConfirm?.();
                close();
              }}
            >
              {confirmLabel}
            </Button>
          ) : (
            <ActionForm action={action} onSubmit={close}>
              <Button type="submit" variant={confirmVariant}>
                {confirmLabel}
              </Button>
            </ActionForm>
          )}
        </div>
      </dialog>
    </>
  );
}
