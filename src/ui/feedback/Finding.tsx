import { useId } from "react";
import type { ReactNode } from "react";

import { Icon } from "../icons/Icon";
import type { IconName } from "../icons/Icon";
import styles from "./finding.module.css";

type Tone = "warn" | "danger" | "calm";
const ICON: Record<Tone, IconName> = { warn: "alert", danger: "bolt", calm: "check" };

type FindingProps = {
  /** warn: needs attention; danger: something fails; calm: all in order (no action). */
  tone: Tone;
  icon?: IconName;
  /** Short label above the sentence, e.g. "Lo que pide atención esta semana". */
  label: ReactNode;
  /** One sentence. */
  children: ReactNode;
  /** The action that resolves it, usually the screen's primary button. */
  action?: ReactNode;
};

/** What asks for attention today. One per screen. */
export function Finding({ tone, icon, label, children, action }: FindingProps) {
  const labelId = useId();
  return (
    <section className={styles.finding} data-tone={tone} aria-labelledby={labelId}>
      <span className={styles.icon}>
        <Icon name={icon ?? ICON[tone]} />
      </span>
      <div>
        <p className={styles.label} id={labelId}>
          {label}
        </p>
        <p className={styles.text}>{children}</p>
      </div>
      {action !== undefined && <div className={styles.action}>{action}</div>}
    </section>
  );
}
