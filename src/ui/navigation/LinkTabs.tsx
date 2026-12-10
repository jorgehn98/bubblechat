"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

import { cx } from "../cx";
import { ScrollRow } from "./ScrollRow";
import styles from "./tabs.module.css";

type LinkTabsProps = {
  /** Accessible name of the nav. */
  label: string;
  tabs: Array<{ href: string; label: ReactNode; current?: boolean }>;
};

/** Route tabs: links with `aria-current="page"`, styled like Tabs. A row too long for the screen scrolls to the current tab. */
export function LinkTabs({ label, tabs }: LinkTabsProps) {
  const list = useRef<HTMLUListElement>(null);
  const current = tabs.find((tab) => tab.current)?.href;
  useEffect(() => {
    const row = list.current;
    const tab = current === undefined ? undefined : row?.querySelector<HTMLElement>(`[href="${CSS.escape(current)}"]`);
    if (!row || !tab) return;
    // Scrolls the row only: scrollIntoView could also move the page.
    const before = tab.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
    row.scrollLeft = before - (row.clientWidth - tab.offsetWidth) / 2;
  }, [current]);
  return (
    <nav aria-label={label}>
      <ScrollRow>
        <ul ref={list} className={styles.list}>
          {tabs.map((tab) => (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={tab.current ? "page" : undefined}
                className={cx(styles.tab, tab.current && styles.current)}
              >
                {tab.label}
              </Link>
            </li>
          ))}
        </ul>
      </ScrollRow>
    </nav>
  );
}
