import { cloneElement, isValidElement } from "react";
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

/**
 * A long email in a title breaks after its "@", not in the middle of the domain. Only a plain string, or an
 * element wrapping one (a title with a class), is touched.
 */
function breakAfterAt(node: ReactNode): ReactNode {
  if (typeof node === "string") {
    if (!node.includes("@")) return node;
    const parts = node.split("@");
    return parts.flatMap((part, i) => (i < parts.length - 1 ? [part, "@", <wbr key={i} />] : [part]));
  }
  if (isValidElement<{ children?: ReactNode }>(node) && typeof node.props.children === "string") {
    return cloneElement(node, undefined, breakAfterAt(node.props.children));
  }
  return node;
}

export function PageHeader({ title, status, subtitle, aside }: PageHeaderProps) {
  return (
    <header className={styles.head}>
      <div>
        <div className={styles.headTitle}>
          <h1 className={styles.h1}>{breakAfterAt(title)}</h1>
          {status}
        </div>
        {subtitle !== undefined && <p className={styles.sub}>{subtitle}</p>}
      </div>
      {aside !== undefined && <div className={styles.headAside}>{aside}</div>}
    </header>
  );
}
