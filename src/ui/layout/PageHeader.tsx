import type { ReactNode } from "react";

import styles from "./layout.module.css";

type PageHeaderProps = {
  /** The object's name, never a greeting. */
  title: ReactNode;
  /** E.g. a StatusPill next to the title. */
  status?: ReactNode;
  /** One line with data. */
  subtitle?: ReactNode;
  /** Right side: coats, or the secondary action. */
  aside?: ReactNode;
};

export function PageHeader({ title, status, subtitle, aside }: PageHeaderProps) {
  return (
    <header className={styles.head}>
      <div>
        <div className={styles.headTitle}>
          <h1 className={styles.h1}>{title}</h1>
          {status}
        </div>
        {subtitle !== undefined && <p className={styles.sub}>{subtitle}</p>}
      </div>
      {aside !== undefined && <div className={styles.headAside}>{aside}</div>}
    </header>
  );
}
