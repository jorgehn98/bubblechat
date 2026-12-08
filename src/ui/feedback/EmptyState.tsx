import type { ReactNode } from "react";

import { cx } from "../cx";
import styles from "./empty-state.module.css";

type EmptyStateProps = {
  /** When it will fill up. */
  children: ReactNode;
  /** The first action, e.g. an ink link. */
  action?: ReactNode;
  className?: string;
};

/** The frame and header stay; this replaces only the list. */
export function EmptyState({ children, action, className }: EmptyStateProps) {
  return (
    <div className={cx(styles.empty, className)}>
      <p>{children}</p>
      {action}
    </div>
  );
}
