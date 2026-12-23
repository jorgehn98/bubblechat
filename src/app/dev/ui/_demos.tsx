"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { parseHexColor } from "@/ui/brand/accent";
import { contrastRatio } from "@/ui/brand/contrast";
import { Button } from "@/ui/controls/Button";
import { useToast } from "@/ui/feedback/Toaster";
import { useTheme } from "@/ui/theme/ThemeController";

import styles from "./gallery.module.css";

export function ToastDemo(props: { ok: string; okMessage: string; error: string; errorMessage: string }) {
  const toast = useToast();
  return (
    <div className={styles.row}>
      <Button onClick={() => toast({ tone: "success", message: props.okMessage })}>{props.ok}</Button>
      <Button variant="danger" onClick={() => toast({ tone: "danger", message: props.errorMessage })}>
        {props.error}
      </Button>
    </div>
  );
}

/** On the client: a loading button cancels its clicks, and a Server Component cannot pass it that handler. */
export function LoadingButtonDemo({ label, loadingLabel }: { label: string; loadingLabel: string }) {
  return (
    <Button variant="primary" loading loadingLabel={loadingLabel}>
      {label}
    </Button>
  );
}

// Same pairs as measureContrast() in design/system.html (without the widget ones).
const PAIRS = [
  ["text1Bg", "--bc-text-1", "--bc-bg"],
  ["text2Bg", "--bc-text-2", "--bc-bg"],
  ["text3Bg", "--bc-text-3", "--bc-bg"],
  ["text3Frame", "--bc-text-3", "--bc-frame"],
  ["text3Surface", "--bc-text-3", "--bc-surface-2"],
  ["accentText", "--bc-accent-text", "--bc-bg"],
  ["inkFill", "--bc-accent-ink", "--bc-accent-fill"],
  ["inkHover", "--bc-accent-ink", "--bc-accent-hover"],
  ["warning", "--bc-warning", "--bc-warning-soft"],
  ["danger", "--bc-danger", "--bc-danger-soft"],
  ["success", "--bc-success", "--bc-success-soft"],
] as const;

type PairKey = (typeof PAIRS)[number][0];
type Measured = { key: PairKey; fg: string; bg: string; ratio: number };

type ContrastLabels = {
  pair: string;
  sample: string;
  colours: string;
  ratio: string;
  verdict: string;
  pass: string;
  fail: string;
  sampleText: string;
  pairs: Record<PairKey, string>;
};

/**
 * Resolves each token pair in this scope through a 1×1 canvas (which also
 * resolves relative colour syntax) and measures it with contrast.ts.
 */
export function ContrastTable({ labels, accent, decimal }: { labels: ContrastLabels; accent: string; decimal: string }) {
  const { resolved } = useTheme();
  const tableRef = useRef<HTMLTableElement>(null);
  const [rows, setRows] = useState<Measured[]>([]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const table = tableRef.current;
      const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      if (!table || !context) return;
      const style = getComputedStyle(table);
      const toHex = (value: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = "#000";
        context.fillStyle = value;
        context.fillRect(0, 0, 1, 1);
        const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
        return `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
      };
      setRows(
        PAIRS.map(([key, fg, bg]) => {
          const a = toHex(style.getPropertyValue(fg).trim());
          const b = toHex(style.getPropertyValue(bg).trim());
          return { key, fg: a, bg: b, ratio: contrastRatio(a, b) };
        }),
      );
    });
    return () => cancelAnimationFrame(frame);
    // The theme and the accent are not read here: they are what changes the CSS being measured.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [resolved, accent]);

  return (
    <table ref={tableRef} className={styles.contrast}>
      <thead>
        <tr>
          <th scope="col">{labels.pair}</th>
          <th scope="col">{labels.sample}</th>
          <th scope="col">{labels.colours}</th>
          <th scope="col" className={styles.end}>
            {labels.ratio}
          </th>
          <th scope="col">{labels.verdict}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const pass = row.ratio >= 4.5;
          const sample = {
            color: parseHexColor(row.fg) ?? undefined,
            background: parseHexColor(row.bg) ?? undefined,
          } satisfies CSSProperties;
          return (
            <tr key={row.key}>
              <td>{labels.pairs[row.key]}</td>
              <td>
                <span className={styles.sample} style={sample}>
                  {labels.sampleText}
                </span>
              </td>
              <td className={styles.mono}>
                {row.fg} / {row.bg}
              </td>
              <td className={`${styles.end} ${styles.mono}`}>{row.ratio.toFixed(2).replace(".", decimal)}:1</td>
              <td className={pass ? styles.pass : styles.fail}>{pass ? labels.pass : labels.fail}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
