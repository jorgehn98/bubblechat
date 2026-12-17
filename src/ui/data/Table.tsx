import { useId } from "react";
import type { ReactNode } from "react";

import { cx } from "../cx";
import { Skeleton } from "../feedback/Skeleton";
import type { SkeletonWidth } from "../feedback/Skeleton";
import styles from "./table.module.css";

export type Column<Row> = {
  key: string;
  header: ReactNode;
  /** null or undefined renders the grey dash of a missing value; a real zero is "0". */
  render: (row: Row) => ReactNode;
  align?: "start" | "end";
  /** Figures: right-aligned, mono, tabular. */
  numeric?: boolean;
  /** Identity or key figure, in the primary text colour. */
  emphasis?: boolean;
  /** Width of the loading bar for this column. */
  skeleton?: SkeletonWidth;
  /**
   * Phones only. As soon as one column has it the table becomes a list of rows (header hidden): `title`
   * is the first line's identity, `side` sits at its right, columns without it follow on the second line
   * and `hidden` ones are left out. Without it the table scrolls with its first column pinned.
   * Each cell carries it as `data-phone`, so a stylesheet can select a role without counting positions.
   */
  phone?: "title" | "side" | "hidden";
};

type TableProps<Row> = {
  caption: ReactNode;
  /** Keep the caption for assistive technology only (the card title already says it). */
  captionHidden?: boolean;
  columns: Array<Column<Row>>;
  rows: Row[];
  rowKey: (row: Row) => string;
  /** Marks one row as selected (`aria-current`), tinted with the accent. */
  selectedKey?: string;
  /** Extra class per row (the gallery uses it to pin the hover state). */
  rowClassName?: (row: Row) => string | undefined;
  /** Renders `loadingRows` skeleton rows and marks the table busy. */
  loading?: boolean;
  loadingRows?: number;
  /** Shown in place of the rows when there are none. */
  empty?: ReactNode;
  /** Total row under an ink rule, by column key. */
  total?: Partial<Record<string, ReactNode>>;
  /** Read by screen readers for a missing value, e.g. "Sin dato". */
  missingLabel?: string;
};

/**
 * Data table. On narrow screens it scrolls inside its own box with the first
 * column pinned (a fade at the right edge says there is more), or, with
 * `phone` columns, becomes two-line rows like the conversations list: the
 * page never scrolls sideways.
 */
export function Table<Row>({
  caption,
  captionHidden = false,
  columns,
  rows,
  rowKey,
  selectedKey,
  rowClassName,
  loading = false,
  loadingRows = 3,
  empty,
  total,
  missingLabel,
}: TableProps<Row>) {
  const captionId = useId();
  const cellClass = (column: Column<Row>) =>
    cx(
      (column.numeric || column.align === "end") && styles.end,
      column.numeric && styles.numeric,
      column.emphasis && styles.emphasis,
      column.phone === "title" && styles.phoneTitle,
      column.phone === "side" && styles.phoneSide,
      column.phone === "hidden" && styles.phoneHidden,
    );
  const list = columns.some((column) => column.phone !== undefined);
  // The cell that names its row: the phone title, else the identity in primary colour, else the first column.
  const rowHeader =
    columns.find((column) => column.phone === "title") ?? columns.find((column) => column.emphasis && !column.numeric) ?? columns[0];
  const missing = (
    <span className={styles.missing}>
      <span aria-hidden="true">—</span>
      {missingLabel && <span className="bc-sr-only">{missingLabel}</span>}
    </span>
  );

  let body: ReactNode;
  if (loading) {
    body = Array.from({ length: loadingRows }, (_, i) => (
      <tr key={i}>
        {columns.map((column) => (
          <td key={column.key} className={cellClass(column)} data-phone={column.phone}>
            <Skeleton width={column.skeleton ?? (column.numeric ? "6ch" : "60%")} />
          </td>
        ))}
      </tr>
    ));
  } else if (rows.length === 0 && empty !== undefined) {
    body = (
      <tr>
        <td colSpan={columns.length} className={styles.emptyCell}>
          {empty}
        </td>
      </tr>
    );
  } else {
    body = rows.map((row) => {
      const key = rowKey(row);
      return (
        <tr key={key} className={rowClassName?.(row)} aria-current={key === selectedKey ? "true" : undefined}>
          {columns.map((column) => {
            const value = column.render(row);
            const Cell = column === rowHeader ? "th" : "td";
            return (
              <Cell key={column.key} scope={column === rowHeader ? "row" : undefined} className={cellClass(column)} data-phone={column.phone}>
                {value ?? missing}
              </Cell>
            );
          })}
        </tr>
      );
    });
  }

  return (
    <div className={cx(styles.frame, list && styles.list)}>
      {/* A named region, focusable so keyboard users can scroll it when it overflows. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <section className={styles.scroll} aria-labelledby={captionId} tabIndex={0} aria-busy={loading || undefined}>
        <table className={styles.table}>
          <caption id={captionId} className={captionHidden ? "bc-sr-only" : styles.caption}>
            {caption}
          </caption>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" className={cellClass(column)} data-phone={column.phone}>
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{body}</tbody>
          {total && !loading && rows.length > 0 && (
            <tfoot>
              <tr>
                {columns.map((column) => {
                  // Only when it says something: an empty header would name nothing.
                  const names = column === rowHeader && total[column.key] != null;
                  const Cell = names ? "th" : "td";
                  return (
                    <Cell key={column.key} scope={names ? "row" : undefined} className={cellClass(column)} data-phone={column.phone}>
                      {total[column.key] ?? missing}
                    </Cell>
                  );
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </section>
    </div>
  );
}
