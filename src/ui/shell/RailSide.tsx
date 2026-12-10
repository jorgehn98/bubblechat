"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

import styles from "./shell.module.css";

/** The tablet band of DESIGN.md §13, where the sidebar folds to an icon rail. */
const RAIL_BAND = "(min-width: 641px) and (max-width: 1024px)";

/**
 * The sidebar. Client only so that Escape dismisses a rail tooltip without moving focus or pointer
 * (WCAG 1.4.13): the `[data-tip]` under either keeps `data-tip-off` until neither is on it.
 */
export function RailSide({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const side = ref.current!;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      for (const tip of side.querySelectorAll("[data-tip]")) {
        if (tip.matches(":hover") || tip.matches(":focus-visible")) tip.setAttribute("data-tip-off", "");
      }
    };
    const onLeave = (event: PointerEvent | FocusEvent) => {
      const tip = (event.target as Element).closest("[data-tip-off]");
      if (!tip || tip.contains(event.relatedTarget as Node | null)) return;
      // One of the two leaves; while the other stays, the dismissed tooltip must not come back.
      if (!tip.matches(event.type === "pointerout" ? ":focus-visible" : ":hover")) tip.removeAttribute("data-tip-off");
    };
    // Blocks whose name only shows as a rail tooltip take focus in the tablet band alone.
    const rail = window.matchMedia(RAIL_BAND);
    const syncFocusable = () => {
      for (const block of side.querySelectorAll("[data-rail-focus]")) {
        if (rail.matches) block.setAttribute("tabindex", "0");
        else block.removeAttribute("tabindex");
      }
    };
    syncFocusable();
    rail.addEventListener("change", syncFocusable);
    document.addEventListener("keydown", onKeyDown);
    side.addEventListener("pointerout", onLeave);
    side.addEventListener("focusout", onLeave);
    return () => {
      rail.removeEventListener("change", syncFocusable);
      document.removeEventListener("keydown", onKeyDown);
      side.removeEventListener("pointerout", onLeave);
      side.removeEventListener("focusout", onLeave);
    };
  }, []);

  return (
    <div ref={ref} className={styles.side}>
      {children}
    </div>
  );
}
