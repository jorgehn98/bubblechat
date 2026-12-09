import { useId } from "react";

import { Button } from "../../controls/Button";
import { Kpi, KpiStrip } from "../../data/KpiStrip";
import { InlineAlert } from "../../feedback/InlineAlert";
import { BlockHeader } from "../../layout/BlockHeader";
import styles from "./home.module.css";

export type MonthKpiItem = {
  label: string;
  /** Preformatted by the platform i18n; ignored while `loading`. */
  value: string;
  unit?: string;
  /** The change or the base of the figure, in words. */
  delta?: string;
  deltaTone?: "neutral" | "warn" | "danger";
};

export type MonthKpisProps = {
  title: string;
  meta?: string;
  /** The first is the figure that answers the screen. Labels are needed even while loading. */
  items: MonthKpiItem[];
  loading?: boolean;
  /** The block could not be read: what failed and when the last good data was, with a retry. `items` keep the last good data. */
  error?: { text: string; retry: string; retryHref: string };
};

/** A titled strip of the month's figures, shared by the client's home and the admin's clients list. */
export function MonthKpis({ title, meta, items, loading = false, error }: MonthKpisProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId}>
      <BlockHeader id={titleId} title={title} meta={meta} />
      {error && (
        <InlineAlert
          className={styles.alert}
          action={
            <Button size="sm" href={error.retryHref} icon="refresh">
              {error.retry}
            </Button>
          }
        >
          {error.text}
        </InlineAlert>
      )}
      {items.length > 0 && (
        <KpiStrip cols={items.length} busy={loading}>
          {items.map((k, i) => (
            <Kpi
              key={k.label}
              label={k.label}
              value={k.value}
              unit={k.unit}
              main={i === 0}
              delta={k.delta}
              deltaTone={k.deltaTone}
              loading={loading}
              skeleton={{ value: i === 0 ? "8ch" : "5ch", delta: "70%" }}
            />
          ))}
        </KpiStrip>
      )}
    </section>
  );
}
