"use client";

import { useEffect, useRef } from "react";
import type { ReactNode, RefObject } from "react";

import styles from "./result-focus.module.css";

/** Focuses the first match that takes it: one inside a hidden tab panel does not. */
function focusFirst(root: HTMLElement, selector: string): boolean {
  for (const element of root.querySelectorAll<HTMLElement>(selector)) {
    if (element.closest("[hidden]") !== null) continue;
    const other = element.closest("[data-own-result]");
    if (other !== null && other !== root && root.contains(other)) continue;
    element.focus();
    if (document.activeElement === element) return true;
  }
  return false;
}

/**
 * After each new `result` of a form action, keeps the keyboard where the result is: on the first field it marks
 * invalid or, when the element that had the focus is gone (a form mounted again, a deleted row), on the result
 * message (`data-result-focus`), then on `data-focus-fallback`. A focus that is still somewhere is not moved, unless it
 * is the heading a closing dialog left it on for want of anything better (`data-focus-rescue`).
 * The first render is not a result, unless `onLoad` says the page already comes with one.
 * `reveal`, for a form longer than the screen: a refusal that leaves the focus where it was is scrolled into view.
 */
export function useResultFocus<E extends HTMLElement>(
  result: unknown,
  { onLoad = false, reveal = false }: { onLoad?: boolean; reveal?: boolean } = {},
): RefObject<E | null> {
  const ref = useRef<E>(null);
  const seen = useRef(onLoad ? undefined : result);
  useEffect(() => {
    if (Object.is(seen.current, result)) return;
    seen.current = result;
    const root = ref.current;
    if (root === null || focusFirst(root, '[aria-invalid="true"]')) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && !active.hasAttribute("data-focus-rescue")) {
      // Not focused: it is an alert, already read out. The jump has no animation, so there is no motion to reduce.
      if (reveal) root.querySelector('[data-result-focus] [role="alert"]')?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (!focusFirst(root, "[data-result-focus]")) focusFirst(root, "[data-focus-fallback]");
  }, [result, reveal]);
  return ref;
}

/**
 * `useResultFocus` around what shows the result; outside any `key` that mounts it again. `own`: what is inside answers
 * to its own action, so a `ResultFocus` around this one leaves it alone.
 */
export function ResultFocus({
  result,
  onLoad,
  reveal,
  own,
  children,
}: {
  result: unknown;
  onLoad?: boolean;
  reveal?: boolean;
  own?: boolean;
  children: ReactNode;
}) {
  const ref = useResultFocus<HTMLDivElement>(result, { onLoad, reveal });
  return (
    <div ref={ref} className={styles.contents} data-own-result={own ? "" : undefined}>
      {children}
    </div>
  );
}
