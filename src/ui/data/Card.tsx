import { useId } from "react";
import type { ReactNode } from "react";

import { cx } from "../cx";
import styles from "./card.module.css";

type CardProps = {
  title: ReactNode;
  headingLevel?: 2 | 3 | 4;
  /** Right of the title: meta text, a pill or an ink link. */
  aside?: ReactNode;
  /** Pinned to the bottom with a rule; e.g. "Ver las 14 conversaciones". */
  footer?: ReactNode;
  /** Lists and tables bring their own padding: set `flush`. */
  flush?: boolean;
  busy?: boolean;
  /** For links to the block (`#id`). */
  id?: string;
  className?: string;
  children: ReactNode;
};

/** A titled block of the sheet. Border, no shadow. */
export function Card({ title, headingLevel = 2, aside, footer, flush = false, busy, id, className, children }: CardProps) {
  const titleId = useId();
  const Heading = `h${headingLevel}` as const;
  return (
    <section id={id} className={cx(styles.card, className)} aria-labelledby={titleId} aria-busy={busy || undefined}>
      <header className={styles.header}>
        <Heading id={titleId} className={styles.title}>
          {title}
        </Heading>
        {aside !== undefined && <div className={styles.aside}>{aside}</div>}
      </header>
      {flush ? children : <div className={styles.body}>{children}</div>}
      {footer !== undefined && <footer className={styles.footer}>{footer}</footer>}
    </section>
  );
}
