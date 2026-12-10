import { useId } from "react";
import type { ReactNode } from "react";

import { cx } from "../cx";
import { Icon } from "../icons/Icon";
import styles from "./field.module.css";

/** What Field passes to its control so label, help and error are wired. */
export type FieldControlProps = {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
};

type FieldProps = {
  label: ReactNode;
  /** Below the control. Never use the placeholder as the label. */
  help?: ReactNode;
  /** Replaces the help, in the error tone; say how to fix it. */
  error?: ReactNode;
  id?: string;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
};

/**
 * Label above, help or error below.
 * `<Field label="Dominio">{(p) => <Input {...p} />}</Field>`
 */
export function Field({ label, help, error, id, className, children }: FieldProps) {
  const autoId = useId();
  const controlId = id ?? autoId;
  const messageId = `${controlId}-message`;
  const message = error ?? help;
  return (
    <div className={cx(styles.field, error !== undefined && styles.invalid, className)}>
      <label htmlFor={controlId} className={styles.label}>
        {label}
      </label>
      {children({
        id: controlId,
        "aria-describedby": message === undefined ? undefined : messageId,
        "aria-invalid": error === undefined ? undefined : true,
      })}
      {message !== undefined && (
        <p id={messageId} className={styles.message}>
          {error !== undefined && <Icon name="alert" size="sm" />}
          <span>{message}</span>
        </p>
      )}
    </div>
  );
}
