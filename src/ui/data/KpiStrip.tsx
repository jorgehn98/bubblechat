import type { CSSProperties, ReactNode } from "react";

import { cx } from "../cx";
import { Skeleton } from "../feedback/Skeleton";
import type { SkeletonWidth } from "../feedback/Skeleton";
import styles from "./kpi.module.css";

type KpiStripProps = {
  /** One column per figure (DESIGN.md §6); 1–6, default 4. Two on phones. */
  cols?: number;
  busy?: boolean;
  children: ReactNode;
  className?: string;
};

/** Figures without cards, separated by 1px rules. */
export function KpiStrip({ cols, busy, children, className }: KpiStripProps) {
  const valid = Number.isInteger(cols) && cols! >= 1 && cols! <= 6;
  const style = valid ? ({ "--bc-cols": cols } as CSSProperties) : undefined;
  return (
    <div className={cx(styles.kpis, className)} style={style} aria-busy={busy || undefined}>
      {children}
    </div>
  );
}

type KpiProps = {
  label: ReactNode;
  value?: ReactNode;
  /** Small unit after the value, e.g. "%". */
  unit?: ReactNode;
  /** The figure that answers the screen: the largest. */
  main?: boolean;
  /** Change with its base in words; neutral unless it is good or bad news. */
  delta?: ReactNode;
  deltaTone?: "neutral" | "warn" | "danger";
  /** Same layout with skeleton bars sized like the data. */
  loading?: boolean;
  skeleton?: { value?: SkeletonWidth; delta?: SkeletonWidth };
};

export function Kpi({ label, value, unit, main = false, delta, deltaTone = "neutral", loading = false, skeleton }: KpiProps) {
  return (
    <div className={styles.kpi}>
      <div className={styles.label}>{label}</div>
      <div className={cx(styles.value, main && styles.main)}>
        {loading ? (
          <Skeleton width={skeleton?.value ?? "2ch"} />
        ) : (
          <>
            {value}
            {unit !== undefined && <small className={styles.unit}>{unit}</small>}
          </>
        )}
      </div>
      {(loading || delta !== undefined) && (
        <div className={cx(styles.delta, styles[deltaTone])}>
          {loading ? <Skeleton width={skeleton?.delta ?? "60%"} /> : delta}
        </div>
      )}
    </div>
  );
}
