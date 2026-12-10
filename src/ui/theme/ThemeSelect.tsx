"use client";

import { useId } from "react";

import seg from "../controls/segmented.module.css";
import { cx } from "../cx";
import { Icon } from "../icons/Icon";
import type { IconName } from "../icons/Icon";
import type { ThemePreference } from "./theme";
import { useTheme } from "./ThemeController";

const OPTIONS: Array<[ThemePreference, IconName]> = [
  ["light", "sun"],
  ["dark", "moon"],
  ["system", "monitor"],
];

type ThemeSelectProps = {
  legend: string;
  labels: Record<ThemePreference, string>;
  /** The legend is visually hidden unless this is set; shown, it goes above the options, which share one row. */
  showLegend?: boolean;
};

/** Light / dark / system as a segmented radio group. Needs a ThemeController above. */
export function ThemeSelect({ legend, labels, showLegend = false }: ThemeSelectProps) {
  const { preference, setPreference } = useTheme();
  const name = useId();
  return (
    <fieldset className={cx(seg.group, showLegend && seg.titled)}>
      <legend className={showLegend ? seg.legend : "bc-sr-only"}>{legend}</legend>
      <span className={seg.options}>
        {OPTIONS.map(([value, icon]) => (
          <label key={value} className={cx(seg.option, preference === value && seg.current)}>
            <input
              type="radio"
              className="bc-sr-only"
              name={name}
              value={value}
              checked={preference === value}
              onChange={() => setPreference(value)}
            />
            <Icon name={icon} size="sm" />
            {labels[value]}
          </label>
        ))}
      </span>
    </fieldset>
  );
}
