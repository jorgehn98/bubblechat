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
import type { ContentHeaderProps } from "../content/ContentHeader";
import { Hidden } from "../Hidden";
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
  error: string;
  retry: string;
  /** Client: one sentence. */
  off: string;
  /** Admin only: the link to the analytics settings. */
  offSettings: string;
};

export type UnansweredView =
  | { state: "ready"; rows: UnansweredRow[] }
  | { state: "loading" }
  /** The list failed to load: the card says so, in place, with a retry. */
  | { state: "error"; retryHref: string }
  /** No analytics model is set. `settingsHref` is for the admin; a client page does not pass it. */
  | { state: "off"; settingsHref?: string };

export type UnansweredTemplateProps = {
  back?: ContentHeaderProps["back"];
  title: string;
  /** The month and bot in words, e.g. "Diciembre de 2026 · Faro". */
  subtitle?: string;
  bots?: ContentHeaderProps["bots"];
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
          <time dateTime={r.dateTime}>{r.lastAsked}</time>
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

  let body;
  if (view.state === "error") {
    body = (
      <div className={styles.pad}>
        <InlineAlert
          action={
            <Button size="sm" href={view.retryHref} icon="refresh">
              {texts.retry}
            </Button>
          }
        >
          {texts.error}
        </InlineAlert>
      </div>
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
    body = (
      <Table
        caption={texts.listTitle}
        captionHidden
        columns={columns}
        rows={view.state === "ready" ? view.rows : []}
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
  }

  return (
    <>
      <ContentHeader back={back} title={title} subtitle={subtitle} bots={bots} />
      <form action={month.action} method="get" className={styles.filter} aria-label={texts.filter.label}>
        <Hidden values={month.hidden} />
        <Field label={texts.filter.month}>
          {(p) => (
            <Select {...p} name="month" defaultValue={month.value}>
              {month.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Button type="submit">{texts.filter.apply}</Button>
      </form>
      <Card title={texts.listTitle} aside={view.state === "ready" ? listMeta : undefined} flush busy={view.state === "loading" || undefined}>
        <p className={styles.note}>{texts.note}</p>
        {body}
      </Card>
    </>
  );
}
