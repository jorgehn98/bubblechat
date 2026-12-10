"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";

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
  /** Name of the menu button and of the panel it opens. */
  menuLabel: string;
  /** Name of the bottom bar: not the same as the navigation inside the menu. */
  tabsLabel: string;
  moreLabel: string;
  /** The sheet, kept between the bars in document order. */
  children: ReactNode;
};

/** The only client part of the shell: the phone menu toggle. Hidden above 640px. */
export function ShellMobile({
  top,
  menu,
  tabs,
  menuLabel,
  tabsLabel,
  moreLabel,
  children,
}: ShellMobileProps) {
  // Open for one pathname only: navigating elsewhere closes the menu without an effect.
  const pathname = usePathname();
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    if (!open) opener.current = event.currentTarget;
    setOpenAt(open ? null : pathname);
  };

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current!;
    const tabsBar = tabsRef.current!;
    // The sheet, under the panel: out of reach of the keyboard and of screen readers while it is covered.
    const covered = panel.nextElementSibling as HTMLElement;
    const wide = window.matchMedia("(min-width: 641px)");
    const close = () => setOpenAt(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    // Any link closes it, also the one of the current page, which navigates nowhere.
    const onClick = (event: Event) => {
      if ((event.target as Element).closest("a")) close();
    };
    // Above 640px the panel and its buttons are gone, and nothing else would lift `inert`.
    const onWide = () => {
      if (wide.matches) close();
    };
    covered.setAttribute("inert", "");
    panel.focus();
    document.addEventListener("keydown", onKeyDown);
    panel.addEventListener("click", onClick);
    tabsBar.addEventListener("click", onClick);
    wide.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      panel.removeEventListener("click", onClick);
      tabsBar.removeEventListener("click", onClick);
      wide.removeEventListener("change", onWide);
      covered.removeAttribute("inert");
      // Focus inside the panel being hidden (or already dropped by the browser) goes back to who opened it.
      const focused = document.activeElement;
      if (panel.contains(focused) || focused === document.body) (wide.matches ? covered : opener.current)?.focus();
    };
  }, [open]);

  // Chromium does not scroll a focused field that is inside the viewport, even when the tab bar covers it, and
  // scroll-padding only acts once something scrolls (WCAG 2.4.12, enhanced): bring it above the bar.
  useEffect(() => {
    const phone = window.matchMedia("(max-width: 640px)");
    const onFocusIn = ({ target }: FocusEvent) => {
      const bar = tabsRef.current;
      // A dialog is above the bar, and the bar's own links are not covered by it.
      if (!phone.matches || !bar || !(target instanceof HTMLElement) || bar.contains(target) || target.closest("dialog")) return;
      // The focus ring is drawn outside the control: it counts as part of what the bar must not cover.
      const outline = getComputedStyle(target);
      const ring = outline.outlineStyle === "none" ? 0 : (Number.parseFloat(outline.outlineWidth) || 0) + (Number.parseFloat(outline.outlineOffset) || 0);
      if (target.getBoundingClientRect().bottom + ring > bar.getBoundingClientRect().top) target.scrollIntoView({ block: "nearest" });
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  return (
    <>
      <header className={styles.topbar}>
        {top}
        <IconButton
          icon={open ? "x" : "menu"}
          label={menuLabel}
          aria-expanded={open}
          aria-controls={panelId}
          className={styles.menuButton}
          onClick={toggle}
        />
      </header>
      {/* A plain named container that takes focus when it opens; a fieldset is for form controls. */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <div ref={panelRef} id={panelId} role="group" aria-label={menuLabel} tabIndex={-1} className={styles.menuPanel} hidden={!open}>
        {menu}
      </div>
      {children}
      <nav ref={tabsRef} aria-label={tabsLabel} className={styles.tabbar}>
        {tabs}
        <button
          type="button"
          className={styles.tab}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={toggle}
        >
          <Icon name="more" />
          {moreLabel}
        </button>
      </nav>
    </>
  );
}
