"use client";

import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

import { Button } from "../controls/Button";
import { IconButton } from "../controls/IconButton";
import { cx } from "../cx";
import type { IconName } from "../icons/Icon";
import styles from "./dialog.module.css";

type DialogProps = {
  trigger: {
    label: ReactNode;
    variant?: "primary" | "secondary" | "danger" | "ink";
    icon?: IconName;
    size?: "md" | "sm";
  };
  title: ReactNode;
  description?: ReactNode;
  /** Accessible name of the close button. */
  closeLabel: string;
  /** The body: usually a form with its own submit. */
  children: ReactNode;
  /** Opens on mount, e.g. when the server sent back errors for the form inside. */
  defaultOpen?: boolean;
  /** Wider sheet for forms with two columns or a preview. */
  wide?: boolean;
};

/**
 * Native modal `<dialog>` with a trigger: Escape and the close button close
 * it, focus returns to the trigger. For a yes/no question use ConfirmDialog.
 */
export function Dialog({ trigger, title, description, closeLabel, children, defaultOpen = false, wide = false }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (defaultOpen) dialogRef.current?.showModal();
  }, [defaultOpen]);

  return (
    <>
      <Button
        ref={triggerRef}
        variant={trigger.variant ?? "secondary"}
        size={trigger.size}
        icon={trigger.icon}
        aria-haspopup="dialog"
        onClick={() => dialogRef.current?.showModal()}
      >
        {trigger.label}
      </Button>
      <dialog
        ref={dialogRef}
        className={cx(styles.dialog, wide && styles.wide)}
        aria-labelledby={titleId}
        aria-describedby={description === undefined ? undefined : descriptionId}
        onClose={() => {
          if (triggerRef.current?.isConnected) triggerRef.current.focus();
        }}
      >
        <div className={styles.head}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          <IconButton icon="x" label={closeLabel} onClick={() => dialogRef.current?.close()} />
        </div>
        {description !== undefined && (
          <p id={descriptionId} className={styles.description}>
            {description}
          </p>
        )}
        <div className={styles.body}>{children}</div>
      </dialog>
    </>
  );
}