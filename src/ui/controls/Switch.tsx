import type { InputHTMLAttributes, ReactNode, Ref } from "react";

import { cx } from "../cx";
import styles from "./check.module.css";

type SwitchProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role"> & {
  label: ReactNode;
  description?: ReactNode;
  ref?: Ref<HTMLInputElement>;
};

/** An on/off setting that applies at once: a checkbox with `role="switch"`. */
export function Switch({ label, description, className, ...rest }: SwitchProps) {
  return (
    <label className={cx(styles.check, styles.switchRow, className)}>
      {/* A native checkbox exposes its checked state to the switch role; aria-checked would go stale. */}
      {/* oxlint-disable-next-line jsx-a11y/role-has-required-aria-props */}
      <input {...rest} type="checkbox" role="switch" className={cx("bc-sr-only", styles.switchInput)} />
      <span className={styles.track} aria-hidden="true">
        <span className={styles.knob} />
      </span>
      <span>
        {label}
        {description !== undefined && <span className={styles.description}>{description}</span>}
      </span>
    </label>
  );
}
