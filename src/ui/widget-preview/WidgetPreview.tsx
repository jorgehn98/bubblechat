import type { CSSProperties } from "react";

import { parseHexColor } from "../brand/accent";
import { Mark } from "../brand/Mark";
import { cx } from "../cx";
import { Icon } from "../icons/Icon";
import styles from "./widget-preview.module.css";

export type WidgetPreviewProps = {
  /** Accessible name of the preview, e.g. "Vista previa del widget". */
  label: string;
  /** The appearance's coat. Only a strict #RRGGBB dresses it; anything else stays neutral. */
  coat?: string;
  /** The widget's own theme; omit it to follow the surrounding one ("según el visitante"). */
  theme?: "light" | "dark";
  position?: "left" | "right";
  /** Corners of the window, as the widget's `style.radius`; lg keeps the preview as it was. */
  radius?: "sm" | "md" | "lg";
  /** Show the open window above the launcher. */
  open?: boolean;
  /** Language of the appearance's texts (notice, privacy, welcome, buttons); the rest is in the page's. */
  lang?: string;
  assistantName: string;
  siteName: string;
  /** The "IA" tag and the AI notice: always visible, never removed. */
  aiTag: string;
  aiNotice: string;
  privacy?: string;
  welcome?: string;
  buttons?: string[];
  inputPlaceholder: string;
  /** Omit it when the appearance hides the signature. */
  poweredBy?: { label: string; name: string };
};

/**
 * Static picture of the widget (anatomy of design/system.html) for the panel.
 * Not the real Preact widget, and not interactive: nothing in it takes focus.
 */
export function WidgetPreview({
  label,
  coat,
  theme,
  position = "right",
  radius = "lg",
  open = true,
  lang,
  assistantName,
  siteName,
  aiTag,
  aiNotice,
  privacy,
  welcome,
  buttons = [],
  inputPlaceholder,
  poweredBy,
}: WidgetPreviewProps) {
  const hex = parseHexColor(coat);
  return (
    <figure
      className={cx("bc-widget", styles.root, position === "left" && styles.left)}
      data-bc-coat={hex === null ? undefined : ""}
      data-theme={theme}
      data-radius={radius}
      style={hex === null ? undefined : ({ "--bc-widget-accent": hex } as CSSProperties)}
      aria-label={label}
    >
      {open && (
        // data-bc-window: a stable hook for layouts that collapse the preview to its launcher.
        <div className={styles.w} data-bc-window="">
          <div className={styles.head}>
            <div className={styles.headRow}>
              <span className={styles.avatar} aria-hidden="true">
                {assistantName.charAt(0)}
              </span>
              <p className={styles.name}>
                <b>{assistantName}</b>
                <span>{siteName}</span>
              </p>
              <span className={styles.close} aria-hidden="true">
                <Icon name="x" />
              </span>
            </div>
            <p className={styles.ai}>
              <span className={styles.tag}>
                <Icon name="bot" size="sm" />
                {aiTag}
              </span>
              <span lang={lang}>{aiNotice}</span>
            </p>
          </div>
          <div className={styles.body}>
            {privacy && (
              <p className={styles.privacy}>
                <Icon name="shield" size="sm" />
                <span lang={lang}>{privacy}</span>
              </p>
            )}
            {welcome && (
              <p className={cx(styles.msg, styles.bot)} lang={lang}>
                {welcome}
              </p>
            )}
            {buttons.length > 0 && (
              <ul className={styles.quick} lang={lang}>
                {buttons.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            )}
          </div>
          <div className={styles.foot}>
            <div className={styles.input} aria-hidden="true">
              <span>{inputPlaceholder}</span>
              <span className={styles.send}>
                <Icon name="send" />
              </span>
            </div>
            {poweredBy && (
              <p className={styles.pow}>
                {poweredBy.label}
                <Mark size={12} />
                <b>{poweredBy.name}</b>
              </p>
            )}
          </div>
        </div>
      )}
      <span className={styles.launcher} aria-hidden="true">
        <Icon name={open ? "down" : "chat"} />
      </span>
    </figure>
  );
}
