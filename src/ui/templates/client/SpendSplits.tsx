import { Card } from "../../data/Card";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { EmptyState } from "../../feedback/EmptyState";
import { Missing } from "./Missing";
import styles from "./spend.module.css";

/** The AI cost at cost price split along one dimension. What cannot be split is "unattributed". */
export type SpendSplit = {
  rows: Array<{ id: string; label: string; /** null: it could not be converted (no exchange rate). */ amount: string | null }>;
  unattributed: string | null;
  total: string | null;
};

export type SpendSplitTexts = {
  title: string;
  name: string;
  amount: string;
  total: string;
  unattributed: string;
  /** Read by screen readers for a dash, e.g. "Sin dato". */
  missing: string;
  /** When the table fills up. */
  empty: string;
  /** Shown while the month's breakdown cannot be read. */
  unavailable: string;
};

type Row = { id: string; label: string; amount: string | null; muted: boolean };

type SpendSplitCardProps = {
  texts: SpendSplitTexts;
  state: "loading" | "error" | { split: SpendSplit };
  /** Model ids are shown in mono. */
  mono?: boolean;
  wide?: boolean;
};

export function SpendSplitCard({ texts, state, mono = false, wide = false }: SpendSplitCardProps) {
  const split = typeof state === "object" ? state.split : null;
  const rows: Row[] = split
    ? [
        ...split.rows.map((r) => ({ ...r, muted: false })),
        ...(split.unattributed === null ? [] : [{ id: "unattributed", label: texts.unattributed, amount: split.unattributed, muted: true }]),
      ]
    : [];
  const columns: Array<Column<Row>> = [
    {
      key: "name",
      header: texts.name,
      skeleton: "60%",
      render: (row) => <span className={mono && !row.muted ? styles.mono : row.muted ? styles.muted : undefined}>{row.label}</span>,
    },
    { key: "amount", header: texts.amount, numeric: true, align: "end", skeleton: "8ch", render: (row) => row.amount },
  ];

  return (
    <Card title={texts.title} flush busy={state === "loading"} className={wide ? styles.wide : undefined}>
      {state === "error" ? (
        <EmptyState>{texts.unavailable}</EmptyState>
      ) : (
        <Table
          caption={texts.title}
          captionHidden
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          missingLabel={texts.missing}
          loading={state === "loading"}
          loadingRows={3}
          empty={<EmptyState>{texts.empty}</EmptyState>}
          total={split && rows.length > 0 ? { name: texts.total, amount: split.total ?? <Missing label={texts.missing} /> } : undefined}
        />
      )}
    </Card>
  );
}
