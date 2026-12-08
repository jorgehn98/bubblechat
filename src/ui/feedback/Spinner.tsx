import { cx } from "../cx";
import styles from "./spinner.module.css";

/** The only loop in the panel; it stops under reduced motion. Decorative: pair it with text. */
export function Spinner({ className }: { className?: string }) {
  return <span className={cx(styles.spinner, className)} aria-hidden="true" />;
}
