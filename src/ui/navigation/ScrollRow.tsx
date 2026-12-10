"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { cx } from "../cx";
import { Icon } from "../icons/Icon";
import styles from "./tabs.module.css";

/**
 * Around a tab row that scrolls inside its box: each side with more content fades out and offers a chevron.
 * The chevrons are a pointer aid only; a tab reached with the keyboard is scrolled clear of them.
 */
export function ScrollRow({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [before, setBefore] = useState(false);
  const [after, setAfter] = useState(false);

  // After every render: the tabs may have changed, and each one is observed.
  useEffect(() => {
    const row = box.current!.firstElementChild!;
    const update = () => {
      // 1px of slack: zoomed layouts leave fractions of a pixel at the ends.
      setBefore(row.scrollLeft > 1);
      setAfter(row.scrollWidth - row.clientWidth - row.scrollLeft > 1);
    };
    // The browser leaves a focused tab under a chevron, or even cut, so the row moves it clear. Keyboard only:
    // moving a tab between press and release would lose the click.
    const reveal = (event: Event) => {
      const tab = event.target as Element;
      // Some browsers focus a scrolling box itself (Firefox): only a tab inside it is revealed.
      if (tab === row || !tab.matches(":focus-visible")) return;
      const clear = parseFloat(getComputedStyle(row).scrollPaddingInlineStart) || 0;
      const view = row.getBoundingClientRect();
      const at = tab.getBoundingClientRect();
      const under = view.left + clear - at.left;
      const over = at.right - (view.right - clear);
      if (under > 0) row.scrollLeft -= under;
      else if (over > 0) row.scrollLeft += over;
    };
    const observer = new ResizeObserver(update);
    // The row for its own width; the tabs for theirs, which change what overflows without resizing the row.
    for (const element of [row, ...row.children]) observer.observe(element);
    row.addEventListener("scroll", update, { passive: true });
    row.addEventListener("focusin", reveal);
    update();
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", update);
      row.removeEventListener("focusin", reveal);
    };
  });

  const chevron = (direction: -1 | 1) => (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      className={cx(styles.more, direction < 0 ? styles.moreBefore : styles.moreAfter)}
      // Focus stays where it was: this button is hidden from assistive technology and goes away at the end.
      onMouseDown={(event) => event.preventDefault()}
      // The chevron sits over the row's edge, not inside it: a sideways wheel or trackpad gesture still scrolls the row.
      onWheel={(event) => {
        box.current!.firstElementChild!.scrollLeft += event.deltaX;
      }}
      onClick={() => {
        const row = box.current!.firstElementChild!;
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        // Less than the whole width, so the tab cut at the edge comes fully into view.
        row.scrollBy({ left: direction * row.clientWidth * 0.8, behavior: still ? "auto" : "smooth" });
      }}
    >
      <Icon name={direction < 0 ? "chevron-left" : "chevron-right"} size="sm" />
    </button>
  );

  return (
    <div ref={box} className={styles.row}>
      {children}
      {before && chevron(-1)}
      {after && chevron(1)}
    </div>
  );
}
