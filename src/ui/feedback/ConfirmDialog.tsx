"use client";

import { useId, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";

import { Button } from "../controls/Button";
import type { IconName } from "../icons/Icon";
import type { FormAction } from "../templates/form-action";
import styles from "./dialog.module.css";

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

/** The heading of the nearest block still on the page, else the main region. Headings of other dialogs are not on screen. */
function focusNearby(blocks: Element[]) {
  const main = document.getElementById("main");
  const heading = blocks
    .filter((block) => block.isConnected && block !== main)
    .flatMap((block) => [...block.querySelectorAll<HTMLElement>("h1, h2, h3, h4")])
    .find((candidate) => !candidate.closest("dialog, [hidden]"));
  const target = heading ?? main;
  if (!target) return;
  if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
  target.focus();
}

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

  // The row goes away after the dialog has closed and given focus back to the trigger, so it is its removal that is
  // watched: the cleanup still sees the trigger in place, and the microtask runs once it is gone.
  useLayoutEffect(() => {
    const button = triggerRef.current!;
    const dialog = dialogRef.current!;
    return () => {
      if (document.activeElement !== button && !dialog.contains(document.activeElement)) return;
      const blocks: Element[] = [];
      for (let block = button.parentElement; block && block !== document.body; block = block.parentElement) blocks.push(block);
      queueMicrotask(() => {
        if (!button.isConnected) focusNearby(blocks);
      });
    };
  }, []);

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
            <form action={action} onSubmit={close}>
              <Button type="submit" variant={confirmVariant}>
                {confirmLabel}
              </Button>
            </form>
          )}
        </div>
      </dialog>
    </>
  );
}
