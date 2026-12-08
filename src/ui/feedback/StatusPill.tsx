import type { ReactNode } from "react";

import { cx } from "../cx";
import styles from "./pill.module.css";

type StatusPillProps = {
  tone: "ok" | "warn" | "danger" | "neutral";
  /** Always a word: colour is never the only signal. One pill per row. */
  children: ReactNode;
  className?: string;
};

export function StatusPill({ tone, children, className }: StatusPillProps) {
  return <span className={cx(styles.pill, styles[tone], className)}>{children}</span>;
}
