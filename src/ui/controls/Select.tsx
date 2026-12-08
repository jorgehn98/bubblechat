import type { Ref, SelectHTMLAttributes } from "react";

import { cx } from "../cx";
import { Icon } from "../icons/Icon";
import styles from "./input.module.css";

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & { ref?: Ref<HTMLSelectElement> };

/** Native select styled as a field; pass `<option>`s as children. */
export function Select({ className, ...rest }: SelectProps) {
  return (
    <span className={cx(styles.selectWrap, className)}>
      <select {...rest} className={cx(styles.input, styles.select)} />
      <Icon name="down" size="sm" className={styles.chevron} />
    </span>
  );
}
