import type { ReactNode } from "react";

import { cx } from "../cx";
import { Icon } from "../icons/Icon";
import type { IconName } from "../icons/Icon";
import styles from "./inline-alert.module.css";

type Tone = "info" | "success" | "warn" | "danger";
const ICON: Record<Tone, IconName> = { info: "info", success: "check", warn: "alert", danger: "alert" };

type InlineAlertProps = {
  tone?: Tone;
  /** What failed, and when the last good data was. */
  children: ReactNode;
  /** E.g. a small secondary "Reintentar" button. */
  action?: ReactNode;
  /** Use "alert" when it appears after an action; omit for content rendered with the page. */
  role?: "alert" | "status";
  /** To link the message from a control with `aria-describedby`. */
  id?: string;
  className?: string;
};

/** A message inside the block it is about. */
export function InlineAlert({ tone = "danger", children, action, role, id, className }: InlineAlertProps) {
  return (
    <div id={id} className={cx(styles.alert, styles[tone], className)} role={role}>
      <Icon name={ICON[tone]} size="sm" className={styles.icon} />
      <span className={styles.text}>{children}</span>
      {action !== undefined && <span className={styles.action}>{action}</span>}
    </div>
  );
}
