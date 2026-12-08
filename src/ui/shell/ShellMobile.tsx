"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

import { IconButton } from "../controls/IconButton";
import { Icon } from "../icons/Icon";
import styles from "./shell.module.css";

type ShellMobileProps = {
  /** Mark and scope for the top bar. */
  top: ReactNode;
  /** Full navigation shown when the menu is open. */
  menu: ReactNode;
  /** Tab bar links (up to four); a "more" button that opens the menu is added. */
  tabs: ReactNode;
  navigationLabel: string;
  openLabel: string;
  closeLabel: string;
  moreLabel: string;
  /** The sheet, kept between the bars in document order. */
  children: ReactNode;
};

/** The only client part of the shell: the phone menu toggle. Hidden above 640px. */
export function ShellMobile({
  top,
  menu,
  tabs,
  navigationLabel,
  openLabel,
  closeLabel,
  moreLabel,
  children,
}: ShellMobileProps) {
  // Open for one pathname only: navigating elsewhere closes the menu without an effect.
  const pathname = usePathname();
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  const setOpen = (value: boolean) => setOpenAt(value ? pathname : null);
  const panelId = useId();
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpenAt(null);
      menuButton.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <>
      <header className={styles.topbar}>
        {top}
        <IconButton
          ref={menuButton}
          icon={open ? "x" : "menu"}
          label={open ? closeLabel : openLabel}
          aria-expanded={open}
          aria-controls={panelId}
          className={styles.menuButton}
          onClick={() => setOpen(!open)}
        />
      </header>
      <div id={panelId} className={styles.menuPanel} hidden={!open}>
        {menu}
      </div>
      {children}
      <nav aria-label={navigationLabel} className={styles.tabbar}>
        {tabs}
        <button
          type="button"
          className={styles.tab}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
        >
          <Icon name="more" />
          {moreLabel}
        </button>
      </nav>
    </>
  );
}
