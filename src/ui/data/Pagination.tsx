import type { ReactNode } from "react";

import { Button } from "../controls/Button";
import styles from "./pagination.module.css";

export type PageControl = {
  label: ReactNode;
  /** The page's URL. Without it, or with `disabled`, it renders disabled. */
  href?: string;
  disabled?: boolean;
};

type PaginationProps = {
  /** Accessible name of the nav, e.g. "Páginas de conversaciones". */
  label: string;
  /** E.g. "Página 2 de 7". */
  status: ReactNode;
  previous: PageControl;
  next: PageControl;
};

export function Pagination({ label, status, previous, next }: PaginationProps) {
  return (
    <nav aria-label={label} className={styles.pagination}>
      <Control control={previous} icon="chevron-left" />
      <p className={styles.status}>{status}</p>
      <Control control={next} iconEnd="chevron-right" />
    </nav>
  );
}

function Control({
  control,
  icon,
  iconEnd,
}: {
  control: PageControl;
  icon?: "chevron-left";
  iconEnd?: "chevron-right";
}) {
  const { label, href, disabled = false } = control;
  if (disabled || href === undefined) {
    return (
      <Button size="sm" icon={icon} iconEnd={iconEnd} disabled>
        {label}
      </Button>
    );
  }
  return (
    <Button size="sm" icon={icon} iconEnd={iconEnd} href={href}>
      {label}
    </Button>
  );
}
