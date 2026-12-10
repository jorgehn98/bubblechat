"use client";

import { useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import { cx } from "../cx";
import { ScrollRow } from "./ScrollRow";
import styles from "./tabs.module.css";

export type TabItem = { id: string; label: ReactNode; panel: ReactNode };

type TabsProps = {
  /** Accessible name of the tab list. */
  label: string;
  tabs: TabItem[];
  defaultTab?: string;
};

/**
 * WAI-ARIA tabs with roving tabindex: arrows move and select, Home/End jump.
 * For tabs that are routes, use LinkTabs.
 */
export function Tabs({ label, tabs, defaultTab }: TabsProps) {
  const [chosen, setActive] = useState(defaultTab);
  // An unknown or missing id falls back to the first tab, so one tab is always focusable.
  const active = tabs.some((t) => t.id === chosen) ? chosen : tabs[0]?.id;
  const base = useId();
  const refs = useRef(new Map<string, HTMLButtonElement>());

  const onKeyDown = (event: KeyboardEvent) => {
    const index = tabs.findIndex((t) => t.id === active);
    const last = tabs.length - 1;
    const target = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[
      event.key
    ];
    const next = target === undefined ? undefined : tabs[target];
    if (!next) return;
    event.preventDefault();
    setActive(next.id);
    refs.current.get(next.id)?.focus();
  };

  return (
    <div>
      <ScrollRow>
        {/* Roving tabindex: focus lives on the tabs, not on the list. */}
        {/* oxlint-disable-next-line jsx-a11y/interactive-supports-focus */}
        <div role="tablist" aria-label={label} className={styles.list} onKeyDown={onKeyDown}>
          {tabs.map((tab) => {
            const selected = tab.id === active;
            return (
              <button
                key={tab.id}
                ref={(node) => {
                  if (node) refs.current.set(tab.id, node);
                  else refs.current.delete(tab.id);
                }}
                type="button"
                role="tab"
                id={`${base}-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`${base}-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                className={cx(styles.tab, selected && styles.current)}
                onClick={() => setActive(tab.id)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </ScrollRow>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`${base}-panel-${tab.id}`}
          aria-labelledby={`${base}-tab-${tab.id}`}
          hidden={tab.id !== active}
          tabIndex={0}
          className={styles.panel}
        >
          {tab.panel}
        </div>
      ))}
    </div>
  );
}
