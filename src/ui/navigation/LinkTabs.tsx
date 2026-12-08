import Link from "next/link";
import type { ReactNode } from "react";

import { cx } from "../cx";
import styles from "./tabs.module.css";

type LinkTabsProps = {
  /** Accessible name of the nav. */
  label: string;
  tabs: Array<{ href: string; label: ReactNode; current?: boolean }>;
};

/** Route tabs: links with `aria-current="page"`, styled like Tabs. */
export function LinkTabs({ label, tabs }: LinkTabsProps) {
  return (
    <nav aria-label={label}>
      <ul className={styles.list}>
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
    </nav>
  );
}
