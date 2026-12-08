import type { ReactNode } from "react";

import { Button } from "../controls/Button";
import styles from "./pagination.module.css";

export type PageControl = {
  label: ReactNode;
  /** A link… */
  href?: string;
  /** …or a client callback. With neither, or `disabled`, it renders disabled. */
  onClick?: () => void;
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
  const { label, href, onClick, disabled = false } = control;
  if (disabled || (href === undefined && onClick === undefined)) {
    return (
      <Button size="sm" icon={icon} iconEnd={iconEnd} disabled>
        {label}
      </Button>
    );
  }
  if (href !== undefined) {
    return (
      <Button size="sm" icon={icon} iconEnd={iconEnd} href={href}>
        {label}
      </Button>
    );
  }
  return (
    <Button size="sm" icon={icon} iconEnd={iconEnd} onClick={onClick}>
      {label}
    </Button>
  );
}
