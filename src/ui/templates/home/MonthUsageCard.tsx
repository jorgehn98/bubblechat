import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Skeleton } from "../../feedback/Skeleton";
import { StatusPill } from "../../feedback/StatusPill";
import { Icon } from "../../icons/Icon";
import type { CSSProperties } from "react";
import styles from "./month-usage.module.css";

export type MonthUsageTexts = {
  /** "Consumo de diciembre". */
  title: string;
  /** The pill next to the title: this is an estimate, not an invoice. */
  estimate: string;
  total: string;
  forecast: string;
  previous: string;
  /** Marks a previous month that is not closed yet. */
  provisional: string;
  /** "Estimación de consumo, no es una factura. Impuestos no incluidos." (or "incluidos", the caller picks). */
  note: string;
  /** Shown with the dash when the total cannot be computed for lack of an exchange rate. */
  noRate: string;
  /** Shown with the forecast's dash when the client is too new to have a day to average. */
  noHistory: string;
  /** Read for a dash. */
  missing: string;
  retry: string;
};

export type MonthUsageData = {
  /** The day of the month over its length, for the bar; `label` and `closes` are preformatted. */
  progress: { day: number; days: number; label: string; closes: string };
  /** Preformatted. null when there is no exchange rate yet: the total is never made up. */
  total: string | null;
  forecast: string | null;
  /** The forecast is a dash because there is no history yet, not for a missing figure. */
  noHistory?: boolean;
  /** Up to 12, newest first. `total` null: closed before there was a rate to show, or not computable yet. */
  previous: Array<{ id: string; month: string; total: string | null; provisional: boolean }>;
};

export type MonthUsageProps = {
  texts: MonthUsageTexts;
  usage:
    | { status: "ready"; data: MonthUsageData }
    | { status: "loading" }
    /** First month without activity: when the figures will appear. */
    | { status: "empty"; progress: MonthUsageData["progress"]; message: string }
    /** The block failed: what, when the last good data was, and that data if there is any. */
    | { status: "error"; message: string; retryHref: string; last?: MonthUsageData };
};

/** The month's day over its length, as a percentage with one decimal, held between 0 and 100. */
export function dayBarPercent(day: number, days: number): number {
  if (!Number.isFinite(day) || !Number.isFinite(days) || days <= 0) return 0;
  return Math.round(Math.min(Math.max(day / days, 0), 1) * 1000) / 10;
}

function DayProgress({ day, days, label, closes }: MonthUsageData["progress"]) {
  return (
    <div>
      <div className={styles.row}>
        <span>{label}</span>
        <span>{closes}</span>
      </div>
      {/* A bar made of boxes, named for assistive technology as DESIGN §7 asks: an <img> would not carry it. */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <div className={styles.bar} role="img" aria-label={label} style={{ "--bc-progress": `${dayBarPercent(day, days)}%` } as CSSProperties}>
        <i />
      </div>
    </div>
  );
}

/**
 * The client's "Consumo del mes" (DESIGN §7): total so far, forecast and previous months, always as an estimate.
 * It has no props for the fee, the infrastructure, the AI or the margin: the client never sees that breakdown (ADR 0013).
 */
export function MonthUsageCard({ texts, usage }: MonthUsageProps) {
  const dash = (
    <span className={styles.dash}>
      <span aria-hidden="true">—</span>
      <span className="bc-sr-only">{texts.missing}</span>
    </span>
  );

  const figures = (data: MonthUsageData) => (
    <>
      <dl className={styles.lines}>
        <div className={styles.total}>
          <dt>{texts.total}</dt>
          <dd>{data.total ?? dash}</dd>
        </div>
        <div className={styles.line}>
          <dt>{texts.forecast}</dt>
          <dd>{data.forecast ?? dash}</dd>
        </div>
      </dl>
      {data.total === null && <p className={styles.noRate}>{texts.noRate}</p>}
      {data.noHistory && <p className={styles.noRate}>{texts.noHistory}</p>}
      {data.previous.length > 0 && (
        <div className={styles.previous}>
          <h3>{texts.previous}</h3>
          <ul>
            {data.previous.map((m) => (
              <li key={m.id} className={styles.line}>
                <span className={styles.month}>
                  {m.month}
                  {m.provisional && <StatusPill tone="neutral">{texts.provisional}</StatusPill>}
                </span>
                <span>{m.total ?? dash}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );

  let body;
  if (usage.status === "loading") {
    body = (
      <>
        <div>
          <Skeleton width="100%" />
        </div>
        <div className={styles.skeletonTotal}>
          <Skeleton width="40%" />
          <Skeleton width="30%" />
        </div>
        <Skeleton width="70%" />
        <Skeleton width="60%" />
      </>
    );
  } else if (usage.status === "empty") {
    body = (
      <>
        <DayProgress {...usage.progress} />
        <p className={styles.empty}>{usage.message}</p>
      </>
    );
  } else if (usage.status === "error") {
    body = (
      <>
        <InlineAlert
          action={
            <Button size="sm" href={usage.retryHref} icon="refresh">
              {texts.retry}
            </Button>
          }
        >
          {usage.message}
        </InlineAlert>
        {usage.last && (
          <>
            <DayProgress {...usage.last.progress} />
            {figures(usage.last)}
          </>
        )}
      </>
    );
  } else {
    body = (
      <>
        <DayProgress {...usage.data.progress} />
        {figures(usage.data)}
      </>
    );
  }

  return (
    <Card title={texts.title} aside={<StatusPill tone="neutral">{texts.estimate}</StatusPill>} busy={usage.status === "loading"}>
      <div className={styles.body}>
        {body}
        <p className={styles.note}>
          <Icon name="info" size="sm" />
          <span>{texts.note}</span>
        </p>
      </div>
    </Card>
  );
}
