import { Card } from "../../data/Card";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { EmptyState } from "../../feedback/EmptyState";
import { StatusPill } from "../../feedback/StatusPill";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import styles from "./spend.module.css";

export type ClosedMonth = {
  /** The month as the reclose action takes it, e.g. "2026-11". */
  id: string;
  label: string;
  /** null: it cannot be computed (the dash). */
  total: string | null;
  /** closed: a frozen photo. provisional: the month before, still computed live. */
  status: "closed" | "provisional";
  closedAt: string | null;
  revision: number | null;
  /** A provisional month Railway does not cover: closing it would be refused, so it is not offered. */
  uncovered?: boolean;
};

export type SpendMonthsTexts = {
  title: string;
  /** The rule of the close, right of the title. */
  rule: string;
  columns: { month: string; total: string; closedAt: string; revision: string; actions: string };
  provisional: string;
  empty: string;
  /** `title` takes `{month}`. */
  reclose: { trigger: string; title: string; description: string; confirm: string };
  /** The same action on a month that was never closed. `title` takes `{month}`. */
  closeNow: { trigger: string; title: string; description: string; confirm: string };
  cancel: string;
  missing: string;
};

type SpendMonthsProps = {
  texts: SpendMonthsTexts;
  /** null while loading or when the block failed. */
  months: ClosedMonth[] | null;
  state: "loading" | "error" | "ready";
  unavailable: string;
  /** Per month: a Server Function bound to its id. Closes it again, or for the first time. */
  reclose: (month: string) => FormAction;
};

/** A row action's label with the month for screen readers: otherwise every row's button reads the same. */
const named = (label: string, month: string) => (
  <>
    {label}
    <span className="bc-sr-only"> {month}</span>
  </>
);

/** The confirmed close of a month that never was: on its provisional row, and on its own breakdown. */
export function CloseNowDialog({ texts, label, action }: { texts: SpendMonthsTexts; /** The month, as people read it. */ label: string; action: FormAction }) {
  return (
    <ConfirmDialog
      trigger={{ label: named(texts.closeNow.trigger, label), icon: "check", size: "sm" }}
      title={fill(texts.closeNow.title, { month: label })}
      description={texts.closeNow.description}
      confirmLabel={texts.closeNow.confirm}
      cancelLabel={texts.cancel}
      action={action}
    />
  );
}

/**
 * Closed months with their total, close date and revision, and the way to compute one again. A month before that is
 * still provisional can be closed by hand, for when the automatic close could not.
 */
export function SpendMonths({ texts, months, state, unavailable, reclose }: SpendMonthsProps) {
  const columns: Array<Column<ClosedMonth>> = [
    { key: "month", header: texts.columns.month, phone: "title", skeleton: "60%", render: (row) => <span className={styles.label}>{row.label}</span> },
    { key: "total", header: texts.columns.total, numeric: true, align: "end", phone: "side", skeleton: "8ch", render: (row) => row.total },
    {
      key: "closedAt",
      header: texts.columns.closedAt,
      skeleton: "8ch",
      render: (row) =>
        row.status === "provisional" ? (
          <StatusPill tone="warn">{texts.provisional}</StatusPill>
        ) : (
          row.closedAt && (
            <>
              <span className={styles.phoneLabel}>{texts.columns.closedAt}: </span>
              {row.closedAt}
            </>
          )
        ),
    },
    {
      key: "revision",
      header: texts.columns.revision,
      numeric: true,
      align: "end",
      skeleton: "2ch",
      // On phones the header is hidden: a bare figure would not say what it counts.
      render: (row) =>
        row.revision === null ? null : (
          <>
            <span className={styles.phoneLabel}>{texts.columns.revision}: </span>
            {String(row.revision)}
          </>
        ),
    },
    {
      key: "actions",
      header: <span className="bc-sr-only">{texts.columns.actions}</span>,
      align: "end",
      skeleton: "8ch",
      render: (row) =>
        row.status === "provisional" ? (
          row.uncovered ? null : <CloseNowDialog texts={texts} label={row.label} action={reclose(row.id)} />
        ) : (
          <ConfirmDialog
            trigger={{ label: named(texts.reclose.trigger, row.label), icon: "refresh", size: "sm" }}
            title={fill(texts.reclose.title, { month: row.label })}
            description={texts.reclose.description}
            confirmLabel={texts.reclose.confirm}
            cancelLabel={texts.cancel}
            action={reclose(row.id)}
          />
        ),
    },
  ];

  return (
    <Card title={texts.title} aside={texts.rule} flush busy={state === "loading"}>
      {state === "error" ? (
        <EmptyState>{unavailable}</EmptyState>
      ) : (
        <Table
          caption={texts.title}
          captionHidden
          columns={columns}
          rows={months ?? []}
          rowKey={(row) => row.id}
          loading={state === "loading"}
          loadingRows={3}
          missingLabel={texts.missing}
          empty={<EmptyState>{texts.empty}</EmptyState>}
        />
      )}
    </Card>
  );
}
