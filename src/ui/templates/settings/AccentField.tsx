"use client";

import { useState } from "react";

import { isNearDangerHue } from "../../brand/accent";
import { Field } from "../../controls/Field";
import { InlineAlert } from "../../feedback/InlineAlert";
import { CoatInput } from "../clients/CoatInput";
import styles from "./settings.module.css";

type AccentFieldProps = {
  label: string;
  help?: string;
  error?: string;
  /** Shown while the typed colour would be mistaken for the error red (DESIGN §9); it never blocks. */
  warning: string;
  name: string;
  defaultValue?: string;
  placeholder?: string;
};

/** The instance accent: a hex field, empty for the default colour, that warns as it is typed. */
export function AccentField({ label, help, error, warning, name, defaultValue = "", placeholder }: AccentFieldProps) {
  const [value, setValue] = useState(defaultValue);
  return (
    <div>
      <Field label={label} help={help} error={error}>
        {(p) => <CoatInput {...p} name={name} required={false} defaultValue={defaultValue} placeholder={placeholder} onValueChange={setValue} />}
      </Field>
      {/* The region exists before the warning, so one that appears while typing is announced. */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <div role="status" className={styles.fieldWarning}>
        {isNearDangerHue(value) && <InlineAlert tone="warn">{warning}</InlineAlert>}
      </div>
    </div>
  );
}
