import type { CSSProperties } from "react";

import { cx } from "../cx";
import styles from "./skeleton.module.css";

export type SkeletonWidth = `${number}%` | `${number}ch` | `${number}em`;
const WIDTH = /^\d+(\.\d+)?(%|ch|em)$/;

/**
 * A grey bar the size of the data it stands for. Decorative: put
 * `aria-busy` on the container that is loading.
 */
export function Skeleton({ width = "100%", className }: { width?: SkeletonWidth; className?: string }) {
  // Validated even though typed: it reaches a style attribute.
  const style = WIDTH.test(width) ? ({ "--bc-skeleton-w": width } as CSSProperties) : undefined;
  return <span className={cx(styles.skeleton, className)} style={style} aria-hidden="true" />;
}
