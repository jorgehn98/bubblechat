import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { InlineAlert } from "../../feedback/InlineAlert";
import styles from "./insights.module.css";

export type ModelMetricsRow = {
  key: string;
  model: string;
  calls: string;
  errors: string | null;
  meanLatency: string | null;
  maxLatency: string | null;
  firstToken: string | null;
  tokensPerSecond: string | null;
  costPerCall: string | null;
};

export type ModelMetricsTexts = {
  title: string;
  meta: string;
  model: string;
  calls: string;
  errors: string;
  meanLatency: string;
  maxLatency: string;
  firstToken: string;
  tokensPerSecond: string;
  costPerCall: string;
  total: string;
  missing: string;
  empty: string;
  error: string;
  retry: string;
};

/** Admin only: one model's metrics of the month, or the bot's total, already worded by the page. */
export type ModelMetricsBreakdown = {
  texts: ModelMetricsTexts;
} & ({ state: "ready"; rows: ModelMetricsRow[]; total: ModelMetricsRow; note: string } | { state: "error"; retryHref: string });

/** The admin's model metrics table: per model and a total row, or its own error with a retry of the same month. */
export function ModelMetricsCard({ data }: { data: ModelMetricsBreakdown }) {
  const t = data.texts;
  if (data.state === "error") {
    return (
      <Card title={t.title} headingLevel={3}>
        <InlineAlert
          action={
            <Button size="sm" href={data.retryHref} icon="refresh">
              {t.retry}
            </Button>
          }
        >
          {t.error}
        </InlineAlert>
      </Card>
    );
  }

  const columns: Array<Column<ModelMetricsRow>> = [
    { key: "model", header: t.model, render: (r) => r.model },
    { key: "calls", header: t.calls, numeric: true, render: (r) => r.calls },
    { key: "errors", header: t.errors, numeric: true, render: (r) => r.errors },
    { key: "meanLatency", header: t.meanLatency, numeric: true, render: (r) => r.meanLatency },
    { key: "maxLatency", header: t.maxLatency, numeric: true, render: (r) => r.maxLatency },
    { key: "firstToken", header: t.firstToken, numeric: true, render: (r) => r.firstToken },
    { key: "tokensPerSecond", header: t.tokensPerSecond, numeric: true, render: (r) => r.tokensPerSecond },
    { key: "costPerCall", header: t.costPerCall, numeric: true, render: (r) => r.costPerCall },
  ];

  return (
    <Card title={t.title} headingLevel={3} aside={t.meta} flush footer={data.note === "" ? undefined : <p className={styles.note}>{data.note}</p>}>
      <Table
        caption={t.title}
        captionHidden
        columns={columns}
        rows={data.rows}
        rowKey={(r) => r.key}
        empty={t.empty}
        missingLabel={t.missing}
        total={{
          model: data.total.model,
          calls: data.total.calls,
          errors: data.total.errors,
          meanLatency: data.total.meanLatency,
          maxLatency: data.total.maxLatency,
          firstToken: data.total.firstToken,
          tokensPerSecond: data.total.tokensPerSecond,
          costPerCall: data.total.costPerCall,
        }}
      />
    </Card>
  );
}
