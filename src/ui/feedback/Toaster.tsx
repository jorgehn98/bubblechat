"use client";

import { createContext, use, useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";

import { IconButton } from "../controls/IconButton";
import { cx } from "../cx";
import { Icon } from "../icons/Icon";
import type { IconName } from "../icons/Icon";
import styles from "./toast.module.css";

type Tone = "info" | "success" | "warn" | "danger";
const ICON: Record<Tone, IconName> = { info: "info", success: "check", warn: "alert", danger: "alert" };

export type ToastInput = {
  tone?: Tone;
  message: ReactNode;
  /** Milliseconds before it goes; null keeps it until closed. Danger toasts stay by default. */
  duration?: number | null;
};

type ToastItem = ToastInput & { id: number };

const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);

/** Returns `toast({ tone, message, duration })`. Needs a Toaster above. */
export function useToast(): (toast: ToastInput) => void {
  const push = use(ToastContext);
  if (!push) throw new Error("useToast needs a <Toaster> above it");
  return push;
}

type ToasterProps = {
  children: ReactNode;
  /** Accessible name of each toast's close button. */
  closeLabel: string;
  /** Default auto-dismiss for non-danger toasts, in milliseconds. */
  duration?: number;
};

/**
 * Hosts the toasts. The live regions exist before any toast arrives, which is
 * what makes screen readers announce them: polite (`role="status"`) for
 * info/success/warn, assertive (`role="alert"`) for danger.
 */
export function Toaster({ children, closeLabel, duration = 6000 }: ToasterProps) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(0);
  const push = useCallback((toast: ToastInput) => {
    nextId.current += 1;
    const id = nextId.current;
    setItems((list) => [...list, { ...toast, id }]);
  }, []);
  const dismiss = useCallback((id: number) => setItems((list) => list.filter((t) => t.id !== id)), []);

  const render = (t: ToastItem) => (
    <Toast
      key={t.id}
      tone={t.tone}
      duration={t.duration === undefined ? (t.tone === "danger" ? null : duration) : t.duration}
      closeLabel={closeLabel}
      onDismiss={() => dismiss(t.id)}
    >
      {t.message}
    </Toast>
  );

  return (
    <ToastContext value={push}>
      {children}
      <div className={styles.region}>
        {/* A plain polite live region; <output> would imply a calculation result. */}
        {/* Not atomic (these roles are by default): a new toast does not read the ones already there again. */}
        {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
        <div role="status" aria-atomic="false" className={styles.stack}>
          {items.filter((t) => t.tone !== "danger").map(render)}
        </div>
        <div role="alert" aria-atomic="false" className={styles.stack}>
          {items.filter((t) => t.tone === "danger").map(render)}
        </div>
      </div>
    </ToastContext>
  );
}

type ToastProps = {
  tone?: Tone;
  children: ReactNode;
  duration: number | null;
  closeLabel: string;
  onDismiss: () => void;
};

/** One toast. The countdown pauses while hovered or focused. */
export function Toast({ tone = "info", children, duration, closeLabel, onDismiss }: ToastProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const remaining = useRef(duration ?? 0);
  const paused = hovered || focused;
  const cameFrom = useRef<HTMLElement | null>(null);

  // Closing takes the focused button with it: focus goes to another toast, else back where it was, else to the content.
  const close = (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    if (document.activeElement === button) {
      const other = [...document.querySelectorAll<HTMLElement>("[data-toast] button")].find((next) => next !== button);
      const back = cameFrom.current?.isConnected ? cameFrom.current : document.getElementById("main");
      (other ?? back)?.focus();
    }
    onDismiss();
  };

  useEffect(() => {
    if (duration === null || paused) return;
    const started = Date.now();
    const timer = setTimeout(onDismiss, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= Date.now() - started;
    };
  }, [duration, paused, onDismiss]);

  return (
    <div
      data-toast=""
      className={cx(styles.toast, styles[tone])}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={(event) => {
        setFocused(true);
        const from = event.relatedTarget as HTMLElement | null;
        if (from && !from.closest("[data-toast]")) cameFrom.current = from;
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <Icon name={ICON[tone]} size="sm" className={styles.icon} />
      <p className={styles.message}>{children}</p>
      <IconButton icon="x" iconSize="sm" label={closeLabel} onClick={close} />
    </div>
  );
}
