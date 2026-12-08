import type { ReactNode } from "react";

import styles from "./layout.module.css";

type BlockHeaderProps = {
  title: ReactNode;
  /** Reference it from the section's `aria-labelledby`. */
  id?: string;
  meta?: ReactNode;
  headingLevel?: 2 | 3;
};

/** Title + meta above a block without a card (e.g. the KPI strip). */
export function BlockHeader({ title, id, meta, headingLevel = 2 }: BlockHeaderProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className={styles.blockHead}>
      <Heading id={id} className={styles.h2}>
        {title}
      </Heading>
      {meta !== undefined && <span className={styles.meta}>{meta}</span>}
    </div>
  );
}
