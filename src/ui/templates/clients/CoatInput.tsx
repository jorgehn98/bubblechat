"use client";

import { useState } from "react";

import type { FieldControlProps } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Coat } from "../../data/Coat";
import styles from "./clients.module.css";

type CoatInputProps = FieldControlProps & {
  name: string;
  defaultValue?: string;
  placeholder?: string;
  /** False where an empty value means "the default colour" (the instance accent). */
  required?: boolean;
  /** Told every change, trimmed as the field holds it. */
  onValueChange?: (value: string) => void;
};

/**
 * Hex field with a live swatch next to it. The swatch only takes the colour
 * once it is a strict #RRGGBB (Coat validates it); the server validates the
 * submitted value on its own.
 */
export function CoatInput({ name, defaultValue = "", placeholder, required = true, onValueChange, ...control }: CoatInputProps) {
  const [value, setValue] = useState(defaultValue);
  return (
    <span className={styles.coatInput}>
      <Input
        {...control}
        name={name}
        value={value}
        onChange={(event) => {
          const next = event.target.value.trim();
          setValue(next);
          onValueChange?.(next);
        }}
        required={required}
        maxLength={7}
        pattern="#[0-9a-fA-F]{6}"
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        className={styles.hex}
      />
      {/* Decorative: the value is in the field; an invalid one stays a neutral swatch. */}
      <Coat color={value} size="lg" />
    </span>
  );
}
