import type { ReactNode } from "react";

import { Button } from "../controls/Button";
import { Field } from "../controls/Field";
import { Select } from "../controls/Select";
import { Hidden } from "./Hidden";
import styles from "./month-picker.module.css";

export type MonthPickerProps = {
  value: string;
  options: Array<{ value: string; label: string }>;
  /** A GET form: the page reads `month`. */
  action?: string;
  /** Keeps the page's other query parameters. */
  hidden?: Record<string, string>;
  texts: { /** Names the form for assistive technology. */ label?: string; month: string; apply: string };
  /** Other controls of the same filter (e.g. the bot), before the month: one form, one button. */
  children?: ReactNode;
};

/** The month select and its button shared by the analytics and spend screens. */
export function MonthPicker({ value, options, action, hidden, texts, children }: MonthPickerProps) {
  return (
    <form action={action} method="get" className={styles.picker} aria-label={texts.label}>
      <Hidden values={hidden} />
      {children}
      <Field label={texts.month}>
        {(p) => (
          // An uncontrolled select keeps what it showed when React reuses it or the browser restores the page: a new
          // month is a new node, and nothing is restored into it.
          <Select {...p} key={value} name="month" defaultValue={value} autoComplete="off">
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Button type="submit">{texts.apply}</Button>
    </form>
  );
}
