import type { Ref, TextareaHTMLAttributes } from "react";

import { cx } from "../cx";
import styles from "./input.module.css";

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> };

export function Textarea({ className, ...rest }: TextareaProps) {
  return <textarea {...rest} className={cx(styles.input, styles.textarea, className)} />;
}
