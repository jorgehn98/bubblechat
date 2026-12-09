import styles from "./spend.module.css";

/** The grey dash of a missing figure, read as `label` by screen readers (the same pattern as `Table`). */
export function Missing({ label }: { label: string }) {
  return (
    <span className={styles.muted}>
      <span aria-hidden="true">—</span>
      <span className="bc-sr-only">{label}</span>
    </span>
  );
}
