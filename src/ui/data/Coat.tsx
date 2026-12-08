import type { CSSProperties, ReactNode } from "react";

import { parseHexColor } from "../brand/accent";
import { cx } from "../cx";
import styles from "./coat.module.css";

type CoatProps = {
  /** A client's colour. Only a strict #RRGGBB reaches the style; anything else shows a neutral swatch. */
  color: unknown;
  size?: "sm" | "lg";
  className?: string;
};

/** The only place a client's colour appears in the panel. Never larger than --bc-swatch-lg. */
export function Coat({ color, size = "sm", className }: CoatProps) {
  const hex = parseHexColor(color);
  return (
    <span
      className={cx(styles.coat, size === "lg" && styles.lg, hex === null && styles.neutral, className)}
      style={hex === null ? undefined : ({ "--bc-coat": hex } as CSSProperties)}
      aria-hidden="true"
    />
  );
}

/** Swatch + name, e.g. which appearance a conversation came from. */
export function CoatTag({ color, children }: { color: unknown; children: ReactNode }) {
  return (
    <span className={styles.tag}>
      <Coat color={color} />
      {children}
    </span>
  );
}
