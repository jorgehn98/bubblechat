import { cx } from "../cx";
import styles from "./pill.module.css";

const TONE = { warn: styles.countWarn, danger: styles.countDanger, neutral: styles.countNeutral };

type CountProps = {
  value: number;
  /** warn / danger for queues that ask for action; neutral is a plain tally. */
  tone?: keyof typeof TONE;
  /** Full phrase for assistive technology, e.g. "2 pendientes". */
  label?: string;
  className?: string;
};

export function Count({ value, tone = "neutral", label, className }: CountProps) {
  return (
    <span className={cx(styles.count, TONE[tone], className)}>
      {label ? (
        <>
          <span aria-hidden="true">{value}</span>
          <span className="bc-sr-only">{label}</span>
        </>
      ) : (
        value
      )}
    </span>
  );
}
