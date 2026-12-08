import type { ReactNode } from "react";

import styles from "./layout.module.css";

/** Main column + side column (`1fr + --bc-side-col`); one column on phones. */
export function Grid({ children }: { children: ReactNode }) {
  return <div className={styles.grid}>{children}</div>;
}

/** A column of cards; the last card stretches so a row's cards share their bottom edge. */
export function Col({ children }: { children: ReactNode }) {
  return <div className={styles.col}>{children}</div>;
}
