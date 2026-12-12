import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Skeleton } from "../../feedback/Skeleton";
import { StatusPill } from "../../feedback/StatusPill";
import { fill } from "../fill";
import { Missing } from "./Missing";
import styles from "./spend.module.css";

/** Every figure preformatted in the instance currency; null is a missing value (a dash), "0,00 €" a real zero. */
export type SpendLines = {
  fee: string | null;
  infra: string | null;
  ai: string | null;
  commission: string | null;
  margin: string | null;
};

export type SpendMonthView = {
  period: {
    /** open: the current month. provisional: the month before, not closed yet. closed: a frozen photo. */
    status: "open" | "provisional" | "closed";
    /** E.g. "diciembre de 2026". */
    label: string;
    /** E.g. "día 8 de 31"; only the month in course. */
    progress: string | null;
    /** False: the client is not billed that month. The figures are what it would cost, charged to nobody. */
    billable?: boolean;
    closedAt: string | null;
    revision: number | null;
  };
  /** The month to close by hand, as the action takes it: an ended month the client is billed that was never closed. */
  closeNow?: string | null;
  lines: SpendLines;
  /** Null without an exchange rate: the total is never made up (a dash). */
  total: string | null;
  /** End-of-month forecast; null for a month that is over, or without an exchange rate (a dash). */
  forecast: string | null;
  /** The rates the notes mention, preformatted ("5,5 %"). */
  rates: { commission: string; margin: string };
  flags: {
    /** Days of the month whose AI cost is still an estimate. */
    estimatedDays: number;
    /** Calls made with the instance key: never reconciled. */
    instanceKey: boolean;
    /** The client has no infrastructure source: the dash is not a zero. */
    noInfraSource: boolean;
    /** There is no ECB rate to convert the AI and infra costs. */
    noFx: boolean;
    /** Some infrastructure usage of the month has no price. */
    unpriced?: boolean;
    /** Railway was not read from the month's first day. */
    uncovered?: boolean;
    /** The month in course has no forecast: the client is too new to have a day to average. */
    noHistory?: boolean;
    /** The fee is the instance default, not the client's own. */
    defaultFee: boolean;
  };
  /** When each source was last read, preformatted; null when there is none. */
  freshness: { openrouter: string | null; railway: string | null; fx: string | null };
};

export type SpendBreakdownTexts = {
  /** Takes `{month}`. */
  title: string;
  columns: { concept: string; amount: string };
  lines: { fee: string; infra: string; ai: string; commission: string; margin: string };
  totalToDate: string;
  totalMonth: string;
  forecast: string;
  forecastNote: string;
  status: { open: string; provisional: string; closed: string };
  /** Takes `{date}` and `{revision}`. */
  closedOn: string;
  provisionalNote: string;
  /** In its place on a month Railway does not cover, which no close will save. */
  provisionalUncovered: string;
  /** In place of the status and its note on a month the client is not billed. */
  notBilled: string;
  missing: string;
  notes: {
    defaultFee: string;
    /** Takes `{rate}`. */
    commission: string;
    /** Takes `{rate}`. */
    margin: string;
    /** Takes `{count}`. */
    estimatedDays: { one: string; other: string };
    instanceKey: string;
    noInfraSource: string;
    noFx: string;
    unpriced: string;
    uncovered: string;
    noHistory: string;
  };
  /** Each source says what it was last read, or that it has not been (`read` takes `{when}`). */
  freshness: {
    openrouter: { read: string; none: string };
    railway: { read: string; none: string };
    fx: { read: string; none: string };
  };
  /** Takes `{month}`. */
  error: { text: string; retry: string };
};

type Row = { key: keyof SpendLines; label: string; amount: string | null; notes: string[] };

/** Why the infrastructure, and with it the total, is a dash: no rate, usage never read, or a missing price. */
function infraNotes({ flags }: SpendMonthView, n: SpendBreakdownTexts["notes"]): string[] {
  return flags.noFx ? [n.noFx] : flags.uncovered ? [n.uncovered] : flags.unpriced ? [n.unpriced] : [];
}

function rows(view: SpendMonthView, t: SpendBreakdownTexts): Row[] {
  const { flags, rates, lines } = view;
  const n = t.notes;
  const estimated =
    flags.estimatedDays > 0
      ? [fill(flags.estimatedDays === 1 ? n.estimatedDays.one : n.estimatedDays.other, { count: String(flags.estimatedDays) })]
      : [];
  return [
    { key: "fee", label: t.lines.fee, amount: lines.fee, notes: flags.defaultFee ? [n.defaultFee] : [] },
    {
      key: "infra",
      label: t.lines.infra,
      amount: lines.infra,
      notes: flags.noInfraSource ? [n.noInfraSource] : infraNotes(view, n),
    },
    {
      key: "ai",
      label: t.lines.ai,
      amount: lines.ai,
      notes: flags.noFx ? [n.noFx] : [...estimated, ...(flags.instanceKey ? [n.instanceKey] : [])],
    },
    { key: "commission", label: t.lines.commission, amount: lines.commission, notes: [fill(n.commission, { rate: rates.commission })] },
    { key: "margin", label: t.lines.margin, amount: lines.margin, notes: [fill(n.margin, { rate: rates.margin })] },
  ];
}

function Concept({ label, notes }: { label: string; notes: string[] }) {
  return (
    <span className={styles.concept}>
      <span className={styles.label}>{label}</span>
      {notes.map((note) => (
        <span key={note} className={styles.note}>
          {note}
        </span>
      ))}
    </span>
  );
}

const labelOnly = (row: Row) => row.label;
const conceptCell = (row: Row) => <Concept label={row.label} notes={row.notes} />;

function columnsOf(texts: SpendBreakdownTexts, concept: (row: Row) => ReactNode): Array<Column<Row>> {
  return [
    { key: "concept", header: texts.columns.concept, render: concept, skeleton: "60%" },
    { key: "amount", header: texts.columns.amount, numeric: true, align: "end", skeleton: "8ch", render: (row) => row.amount },
  ];
}

type SpendBreakdownProps = {
  texts: SpendBreakdownTexts;
  /** The month that is loading or failed has no view yet; its label is still known. */
  monthLabel: string;
  block:
    | { status: "loading" }
    | { status: "error"; /** The last good figure as a sentence, or null when there never was one. */ lastGood: string | null; retryHref: string }
    | { status: "ready"; view: SpendMonthView };
  /** "Actualizar ahora": asks the sources to be read again. Beside how fresh they are. */
  refresh?: ReactNode;
  /** "Cerrar ahora", for a month with `closeNow`. */
  close?: ReactNode;
};

/** The month's amounts for one client, as the admin sees them: fee, infra, AI at cost, commission, margin and the total. */
export function SpendBreakdown({ texts, monthLabel, block, refresh, close }: SpendBreakdownProps) {
  const title = fill(texts.title, { month: monthLabel });
  if (block.status === "error") {
    return (
      <Card title={title}>
        <InlineAlert
          tone="danger"
          role="alert"
          action={
            <Button size="sm" icon="refresh" href={block.retryHref}>
              {texts.error.retry}
            </Button>
          }
        >
          {fill(texts.error.text, { month: monthLabel })}
          {block.lastGood !== null && <> {block.lastGood}</>}
        </InlineAlert>
      </Card>
    );
  }

  if (block.status === "loading") {
    const placeholder: Row[] = (["fee", "infra", "ai", "commission", "margin"] as const).map((key) => ({
      key,
      label: texts.lines[key],
      amount: null,
      notes: [],
    }));
    return (
      <Card title={title} busy flush footer={<Skeleton width="40%" />}>
        <Table
          caption={title}
          captionHidden
          columns={columnsOf(texts, labelOnly)}
          rows={placeholder}
          rowKey={(row) => row.key}
          loading
          loadingRows={5}
        />
      </Card>
    );
  }

  const { view } = block;
  const { period } = view;
  const billed = period.billable !== false;
  const list = rows(view, texts);
  const totalLabel = period.status === "open" ? texts.totalToDate : texts.totalMonth;
  const sources = [
    ["openrouter", texts.freshness.openrouter, view.freshness.openrouter],
    ["railway", texts.freshness.railway, view.freshness.railway],
    ["fx", texts.freshness.fx, view.freshness.fx],
  ] as const;

  return (
    <Card
      title={title}
      flush
      aside={
        <span className={styles.pillAside}>
          {period.progress !== null && <span>{period.progress}</span>}
          {billed && (
            <StatusPill tone={period.status === "closed" ? "ok" : period.status === "provisional" ? "warn" : "neutral"}>
              {texts.status[period.status]}
            </StatusPill>
          )}
        </span>
      }
      footer={
        <div className={styles.footer}>
          {period.status === "closed" ? (
            <p className={styles.small}>
              {fill(texts.closedOn, { date: period.closedAt ?? texts.missing, revision: String(period.revision ?? 1) })}
            </p>
          ) : (
            <>
              {billed && (period.status === "open" || view.forecast !== null) && (
                <p className={styles.forecast}>
                  <span>{texts.forecast}</span>
                  <span className={styles.forecastValue}>{view.forecast ?? <Missing label={texts.missing} />}</span>
                </p>
              )}
              {billed && view.flags.noHistory && <p className={styles.small}>{texts.notes.noHistory}</p>}
              <p className={styles.small}>
                {!billed ? texts.notBilled : period.status !== "provisional" ? texts.forecastNote : view.flags.uncovered ? texts.provisionalUncovered : texts.provisionalNote}
              </p>
              <ul className={styles.freshness}>
                {sources.map(([key, text, when]) => (
                  <li key={key}>{when === null ? text.none : fill(text.read, { when })}</li>
                ))}
              </ul>
            </>
          )}
          {(close || refresh) && (
            <div className={styles.actions}>
              {close}
              {refresh}
            </div>
          )}
        </div>
      }
    >
      <Table
        caption={title}
        captionHidden
        columns={columnsOf(texts, conceptCell)}
        rows={list}
        rowKey={(row) => row.key}
        missingLabel={texts.missing}
        total={{
          concept: <Concept label={totalLabel} notes={infraNotes(view, texts.notes)} />,
          amount: view.total ?? <Missing label={texts.missing} />,
        }}
      />
    </Card>
  );
}
