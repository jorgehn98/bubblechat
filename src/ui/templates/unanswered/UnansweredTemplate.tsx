import Link from "next/link";

import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Select } from "../../controls/Select";
import { Card } from "../../data/Card";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { ContentHeader } from "../content/ContentHeader";
import type { BotSwitcher, ContentHeaderProps } from "../content/ContentHeader";
import { MonthPicker } from "../MonthPicker";
import styles from "./unanswered.module.css";

export type UnansweredRow = {
  id: string;
  /** The question as the analysis worded it: plain text from a model, never Markdown or a link. */
  question: string;
  /** Preformatted: how many conversations asked it. */
  conversations: string;
  /** Preformatted, e.g. "hoy 09:15". */
  lastAsked: string;
  dateTime?: string;
  /** The transcript of one conversation that asked it. */
  conversationHref: string;
  /** Opens the knowledge text form with the question already written; a person writes the answer. */
  addHref: string;
};

export type UnansweredTexts = {
  listTitle: string;
  /** Under the title of the list: what "Añadir al conocimiento" does. */
  note: string;
  filter: { label: string; month: string; apply: string };
  columns: { question: string; conversations: string; lastAsked: string; actions: string };
  /** Read for a missing value, e.g. "Sin dato". */
  missing: string;
  /** The row's actions; the question is added for screen readers. */
  open: string;
  add: string;
  /** No unanswered question in the month: when they will show up. */
  empty: string;
  /** What failed, with no promise of older data. */
  error: string;
  /** What failed and when the last good data was; only read when the view carries `last`. */
  errorLast: string;
  retry: string;
  /** Client: one sentence. */
  off: string;
  /** Admin only: the link to the analytics settings. */
  offSettings: string;
};

export type UnansweredView =
  | { state: "ready"; rows: UnansweredRow[] }
  | { state: "loading" }
  /** The list failed to load: the card says so, in place, with a retry, above `last` (the last good list) when there is one. */
  | { state: "error"; retryHref: string; last?: Extract<UnansweredView, { state: "ready" }> }
  /** No analytics model is set. `settingsHref` is for the admin; a client page does not pass it. */
  | { state: "off"; settingsHref?: string };

export type UnansweredTemplateProps = {
  back?: ContentHeaderProps["back"];
  title: string;
  /** The month and bot in words, e.g. "Diciembre de 2026 · Faro". */
  subtitle?: string;
  /** A client with several bots picks one in the same form as the month; rendered with two or more options. */
  bots?: Pick<BotSwitcher, "label" | "name" | "options" | "value">;
  month: { value: string; options: Array<{ value: string; label: string }>; action: string; hidden?: Record<string, string> };
  view: UnansweredView;
  /** Preformatted, e.g. "5 preguntas"; beside the list's title. */
  listMeta?: string;
  /** First action of the empty state, e.g. a link to the bot's knowledge. */
  emptyAction?: { href: string; label: string };
  /** The admin sees the link to the analytics settings when analytics is off; a client user never does. */
  admin?: boolean;
  texts: UnansweredTexts;
};

/** The month's questions the bot could not answer, each with "Añadir al conocimiento". Client and admin. */
export function UnansweredTemplate({ back, title, subtitle, bots, month, view, listMeta, emptyAction, admin = false, texts }: UnansweredTemplateProps) {
  const columns: Array<Column<UnansweredRow>> = [
    {
      key: "question",
      header: texts.columns.question,
      phone: "title",
      skeleton: "40%",
      render: (r) => <span className={styles.question}>{r.question}</span>,
    },
    // On phones the header is hidden and these two sit on the row's second line, so each says what it is.
    {
      key: "conversations",
      header: texts.columns.conversations,
      numeric: true,
      emphasis: true,
      render: (r) => (
        <>
          <span className={styles.phoneLabel}>{texts.columns.conversations}: </span>
          {r.conversations}
        </>
      ),
    },
    {
      key: "lastAsked",
      header: texts.columns.lastAsked,
      skeleton: "10ch",
      render: (r) => (
        <>
          <span className={styles.phoneLabel}>{texts.columns.lastAsked}: </span>
          <time dateTime={r.dateTime} className={styles.when}>
            {r.lastAsked}
          </time>
        </>
      ),
    },
    {
      key: "actions",
      header: <span className="bc-sr-only">{texts.columns.actions}</span>,
      align: "end",
      skeleton: "24ch",
      render: (r) => (
        <span className={styles.actions}>
          <Button variant="ink" size="sm" href={r.conversationHref}>
            {texts.open}
            <span className="bc-sr-only">: {r.question}</span>
          </Button>
          <Button size="sm" href={r.addHref} icon="plus">
            {texts.add}
            <span className="bc-sr-only">: {r.question}</span>
          </Button>
        </span>
      ),
    },
  ];

  // The list's rows: the current ones, or the last good ones under an error.
  const shown = view.state === "ready" ? view : view.state === "error" ? view.last : undefined;
  const table = (
    <Table
      caption={texts.listTitle}
      captionHidden
      columns={columns}
      rows={shown?.rows ?? []}
      rowKey={(r) => r.id}
      loading={view.state === "loading"}
      loadingRows={4}
      missingLabel={texts.missing}
      empty={
        <EmptyState
          action={
            emptyAction && (
              <Button variant="ink" href={emptyAction.href} iconEnd="arrow">
                {emptyAction.label}
              </Button>
            )
          }
        >
          {texts.empty}
        </EmptyState>
      }
    />
  );

  let body;
  if (view.state === "error") {
    body = (
      <>
        <div className={styles.pad}>
          <InlineAlert
            action={
              <Button size="sm" href={view.retryHref} icon="refresh">
                {texts.retry}
              </Button>
            }
          >
            {view.last ? texts.errorLast : texts.error}
          </InlineAlert>
        </div>
        {view.last && table}
      </>
    );
  } else if (view.state === "off") {
    body = (
      <div className={styles.pad}>
        <InlineAlert tone="info">
          {texts.off}
          {admin && view.settingsHref !== undefined && (
            <>
              {" "}
              <Link href={view.settingsHref} className={styles.link}>
                {texts.offSettings}
              </Link>
            </>
          )}
        </InlineAlert>
      </div>
    );
  } else {
    body = table;
  }

  return (
    <>
      <ContentHeader back={back} title={title} subtitle={subtitle} />
      <MonthPicker value={month.value} options={month.options} action={month.action} hidden={month.hidden} texts={texts.filter}>
        {bots !== undefined && bots.options.length > 1 && (
          <Field label={bots.label}>
            {(p) => (
              <Select {...p} key={bots.value} name={bots.name} defaultValue={bots.value} autoComplete="off">
                {bots.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
      </MonthPicker>
      <Card title={texts.listTitle} aside={view.state === "ready" ? listMeta : undefined} flush busy={view.state === "loading" || undefined}>
        {shown && <p className={styles.note}>{texts.note}</p>}
        {body}
      </Card>
    </>
  );
}
