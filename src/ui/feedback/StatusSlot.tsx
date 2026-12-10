"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

import { InlineAlert } from "./InlineAlert";
import styles from "./status-slot.module.css";

type StatusSlotProps = {
  /** A danger message interrupts (`role="alert"`); the rest wait their turn in the status region. */
  tone?: "info" | "success" | "warn" | "danger";
  /** The message; without one the slot is empty and takes no room. */
  children?: ReactNode;
  /** E.g. a copy button. */
  action?: ReactNode;
  /** For the box around the message, e.g. its place in a grid. */
  className?: string;
  /** A new value moves the focus to the message: for one that is shown only once. */
  focusKey?: string;
};

/**
 * The message of a result. Its `role="status"` region is mounted before there is anything to say: many screen
 * readers do not announce a region that arrives together with its text.
 */
export function StatusSlot({ tone = "success", children, action, className, focusKey }: StatusSlotProps) {
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusKey !== undefined) region.current?.focus();
  }, [focusKey]);

  const shown = children !== undefined && children !== null && children !== false;
  const urgent = shown && tone === "danger";
  const polite = shown && !urgent;
  return (
    <>
      {/* The region itself, not an <output>: it holds a block, not a form's value. */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <div ref={region} role="status" tabIndex={-1} className={polite ? className : styles.empty} data-result-focus={polite ? "" : undefined}>
        {polite && (
          <InlineAlert tone={tone} action={action}>
            {children}
          </InlineAlert>
        )}
      </div>
      {urgent && (
        <div tabIndex={-1} className={className} data-result-focus="">
          <InlineAlert tone="danger" role="alert" action={action}>
            {children}
          </InlineAlert>
        </div>
      )}
    </>
  );
}
