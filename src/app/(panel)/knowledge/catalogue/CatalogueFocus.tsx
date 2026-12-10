"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

import { useResultFocus } from "@/ui/a11y/ResultFocus";

import styles from "./catalogue-focus.module.css";

/**
 * The page mounts the catalogue again on every result and every row opened or closed, which drops the focus. This
 * outlives it: when the editor closes, the focus goes back to its row ("Añadir fila" for a new one); after a save
 * or a delete, to the notice. An opening editor takes it by itself.
 */
export function CatalogueFocus({ screen, editing, saved, children }: {
  /** The key of the screen: a new one is a new result. */
  screen: string;
  /** The row open in the editor, or "new". */
  editing?: string;
  /** The page says what a command did. */
  saved: boolean;
  children: ReactNode;
}) {
  // Declared first: the row, when there is nothing to read, wins over the notice's rule.
  const previous = useRef(editing);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const closed = previous.current;
    previous.current = editing;
    if (closed === undefined || editing !== undefined || saved) return;
    root.current?.querySelector<HTMLElement>(`a[href*="row=${encodeURIComponent(closed)}"]`)?.focus();
  }, [editing, saved]);
  const result = useResultFocus<HTMLDivElement>(screen);

  return (
    <div ref={result} className={styles.contents}>
      <div ref={root} className={styles.contents}>
        {children}
      </div>
    </div>
  );
}
