"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, InputHTMLAttributes } from "react";

import { cx } from "../cx";
import button from "./button.module.css";
import styles from "./file-input.module.css";

export type FileInputTexts = {
  /** The button's label. */
  choose: string;
  /** Shown while no file is chosen. */
  none: string;
};

type FileInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className" | "children"> & {
  /** Needed: the button is the label of the input. Field passes it. */
  id: string;
  texts: FileInputTexts;
};

/**
 * A file field with the panel's own words: the browser's "Choose file / No file chosen" follows the
 * browser's language, not the panel's. The real `<input type="file">` stays in the form, hidden but
 * focusable, so the file posts and the dialog opens without JavaScript; only the chosen name needs it.
 * The name follows the input when its form is reset too (React resets the form after an action, with no
 * `change` event), by rereading `files` once the reset has run.
 */
export function FileInput({ texts, id, onChange, "aria-describedby": describedBy, ...rest }: FileInputProps) {
  const nameId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    // A microtask: the listener runs before the browser empties the field on a reset.
    const reread = () => queueMicrotask(() => setName(input.current?.files?.[0]?.name ?? null));
    form.addEventListener("reset", reread);
    return () => form.removeEventListener("reset", reread);
  }, []);
  const change = (event: ChangeEvent<HTMLInputElement>) => {
    setName(event.currentTarget.files?.[0]?.name ?? null);
    onChange?.(event);
  };
  return (
    <span className={styles.file}>
      <input
        {...rest}
        ref={input}
        id={id}
        type="file"
        className={cx("bc-sr-only", styles.native)}
        aria-describedby={cx(describedBy, nameId)}
        onChange={change}
      />
      <label htmlFor={id} className={cx(button.button, button.secondary, styles.choose)}>
        {texts.choose}
      </label>
      {/* An <output> is a polite live region: choosing a file announces its name. */}
      <output id={nameId} className={cx(styles.name, name === null && styles.none)} title={name ?? undefined}>
        {name ?? texts.none}
      </output>
    </span>
  );
}