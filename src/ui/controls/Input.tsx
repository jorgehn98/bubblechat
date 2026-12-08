import type { InputHTMLAttributes, Ref } from "react";

import { cx } from "../cx";
import styles from "./input.module.css";

type InputProps = InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> };

export function Input({ className, ...rest }: InputProps) {
  return <input {...rest} className={cx(styles.input, className)} />;
}
