"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Person } from "./Person";
import styles from "./user-menu.module.css";

type UserMenuProps = {
  name: string;
  role: string;
  initial?: string;
  /** Panel content: theme and locale selectors, links… */
  children: ReactNode;
};

/**
 * Disclosure, not `role="menu"`: the person row is a button with
 * `aria-expanded` that shows a panel (no chevron: the sidebar has no room for
 * it next to the name, as in system.html). Escape closes it and returns focus; a click outside or focus moving
 * elsewhere closes it.
 */
export function UserMenu({ name, role, initial, children }: UserMenuProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const root = rootRef.current!;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.contains(event.target as Node)) setOpen(false);
    };
    // On the root, not the document: Escape stops here, so it does not also close the phone menu around it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    // No `relatedTarget` is a click on nothing focusable or leaving the window: neither moves focus elsewhere.
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget && !root.contains(event.relatedTarget as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    root.addEventListener("keydown", onKeyDown);
    root.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("keydown", onKeyDown);
      root.removeEventListener("focusout", onFocusOut);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.trigger}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={(event) => {
          // Safari does not focus a clicked button, and Escape is heard from inside the menu.
          event.currentTarget.focus();
          setOpen((value) => !value);
        }}
      >
        <Person name={name} role={role} initial={initial} />
      </button>
      <div id={panelId} className={styles.panel} tabIndex={-1} hidden={!open}>
        {children}
      </div>
    </div>
  );
}
