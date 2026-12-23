"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Checkbox } from "../../controls/Checkbox";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { Card } from "../../data/Card";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { Dialog } from "../../feedback/Dialog";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusSlot } from "../../feedback/StatusSlot";
import { PageHeader } from "../../layout/PageHeader";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { Hidden } from "../Hidden";
import { SubmitButton } from "../SubmitButton";
import styles from "./privacy.module.css";

export type PrivacyKind = "email" | "phone" | "conversationId";

/** A lead or a conversation the search proposes, as the table shows it (everything preformatted). */
export type Candidate = {
  id: string;
  bot: string;
  client: string;
  /** Preformatted; a conversation without messages has none. */
  date?: string;
  /** Each reason as a sentence. */
  reasons: string[];
  /** Where to check it: the contact or the transcript. */
  href: string;
};

export type PrivacyResults = { leads: Candidate[]; conversations: Candidate[]; truncated: boolean };

/** What an erasure did, preformatted; what stays outside the app besides these is fixed text. */
export type ErasureView = {
  erased: { leads: number; conversations: number };
  /** The dates the webhook accepted the leads, as one preformatted list; empty when none had been. */
  delivered: string;
  /** The last attempt of the leads whose delivery was in flight when they were erased, preformatted; empty when none. */
  possible: string;
  /** The external tools the bot called with their counts ("stock (2), crm (1)"), preformatted; empty when none. */
  external: string;
};

type PrivacyTexts = {
  title: string;
  subtitle: string;
  search: {
    title: string;
    meta: string;
    kind: string;
    kinds: Record<PrivacyKind, string>;
    value: string;
    help: string;
    submit: string;
    submitting: string;
  };
  results: {
    title: string;
    intro: string;
    truncated: string;
    empty: string;
    /** "{contacts} y {conversations} seleccionados". */
    selected: string;
    leads: ListTexts;
    conversations: ListTexts;
    newTab: string;
  };
  actions: {
    title: string;
    none: string;
    export: string;
    exportHelp: string;
    erase: {
      trigger: string;
      title: string;
      /** "{contacts} and {conversations} will be deleted…". */
      description: string;
      label: string;
      help: string;
      confirm: string;
      /** While the erasure runs. */
      pending: string;
      disabled: string;
      close: string;
    };
  };
  /** The counted nouns by plural form, with `{count}`. */
  counts: { contacts: { one: string; other: string }; conversations: { one: string; other: string } };
  report: {
    title: string;
    erased: string;
    outsideTitle: string;
    outsideMeta: string;
    delivered: string;
    noDelivered: string;
    /** A delivery that was in flight and may have arrived: "{list}" are the dates of its last attempt. */
    possible: string;
    external: string;
    noExternal: string;
    providers: string;
    backups: string;
    idRecords: string;
    browserSession: string;
    again: string;
  };
};

type ListTexts = {
  title: string;
  caption: string;
  selectAll: string;
  select: string;
  columns: { bot: string; client: string; date: string; reasons: string; open: string };
  open: string;
  noMessages?: string;
};

export type PrivacyTemplateProps = {
  /** What the search form shows: after a result, what was searched. */
  values: { kind: PrivacyKind; value: string };
  errors?: { value?: string };
  formError?: string;
  results?: PrivacyResults;
  /** Changes with every new result: the selection starts empty again. */
  resultsKey: number;
  /** Changes with every answer: React resets a form once its action ends, and a select goes back to its first option unless the form is mounted anew. */
  formKey: number;
  report?: ErasureView;
  /**
   * One action for every form, told apart by the hidden `intent`: `search` (kind, value), `erase` (leadIds,
   * conversationIds, confirm) and `reset`.
   */
  action: FormAction;
  /** Where the export form POSTs the selected ids (never a link: the ids must not sit in a URL). */
  exportAction: string;
  /** The word the admin types to confirm an erasure. */
  confirmWord: string;
  /** The panel's language, for the counts that change as the selection does. */
  locale: string;
  texts: PrivacyTexts;
};

/**
 * The admin's rights screen: find a person, check each candidate, then export or erase what was
 * confirmed, and read what stays outside. Nothing is preselected.
 */
export function PrivacyTemplate({ values, errors, formError, results, resultsKey, formKey, report, action, exportAction, confirmWord, locale, texts }: PrivacyTemplateProps) {
  const s = texts.search;
  return (
    <div className={styles.layout}>
      <PageHeader title={texts.title} subtitle={texts.subtitle} />
      <Card title={s.title} aside={s.meta}>
        <form key={formKey} action={action} className={styles.stack}>
          <Hidden values={{ intent: "search" }} />
          <StatusSlot tone="danger">{formError}</StatusSlot>
          <div className={styles.searchRow}>
            <Field label={s.kind}>
              {(p) => (
                <Select {...p} name="kind" defaultValue={values.kind}>
                  {(["email", "phone", "conversationId"] as const).map((kind) => (
                    <option key={kind} value={kind}>
                      {s.kinds[kind]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={s.value} help={s.help} error={errors?.value}>
              {(p) => <Input {...p} name="value" autoComplete="off" spellCheck={false} defaultValue={values.value} required />}
            </Field>
            <SubmitButton pendingLabel={s.submitting} icon="send">
              {s.submit}
            </SubmitButton>
          </div>
        </form>
      </Card>
      {/* Mounted from the start, so what a search or an erasure did is announced. */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <p role="status" className="bc-sr-only">
        {summary(report, results, locale, texts)}
      </p>
      {report !== undefined ? (
        <Block key="report" label={texts.report.title}>
          <Report report={report} action={action} locale={locale} texts={texts} />
        </Block>
      ) : (
        results !== undefined && (
          <Block key={resultsKey} label={texts.results.title}>
            <Results results={results} action={action} exportAction={exportAction} confirmWord={confirmWord} locale={locale} texts={texts} />
          </Block>
        )
      )}
    </div>
  );
}

/** The outcome in a sentence: what was found, or what was erased. */
function summary(report: ErasureView | undefined, results: PrivacyResults | undefined, locale: string, texts: PrivacyTexts): string {
  if (report !== undefined) return erasedText(report, locale, texts);
  if (results === undefined) return "";
  if (results.leads.length + results.conversations.length === 0) return texts.results.empty;
  const contacts = counted(locale, texts.counts.contacts, results.leads.length);
  const conversations = counted(locale, texts.counts.conversations, results.conversations.length);
  return `${texts.results.title}: ${contacts}, ${conversations}`;
}

function erasedText(report: ErasureView, locale: string, texts: PrivacyTexts): string {
  return fill(texts.report.erased, {
    contacts: counted(locale, texts.counts.contacts, report.erased.leads),
    conversations: counted(locale, texts.counts.conversations, report.erased.conversations),
  });
}

/** A result block: it takes the focus when it appears, since the form that asked for it was mounted again or is gone. */
function Block({ label, children }: { label: string; children: ReactNode }) {
  const block = useRef<HTMLElement>(null);
  useEffect(() => block.current?.focus(), []);
  return (
    <section ref={block} tabIndex={-1} aria-label={label} className={styles.layout}>
      {children}
    </section>
  );
}

/** `one` or `other` by the language's plural rules, with `{count}` formatted for it (the platform's `plural`, which a template may not import). */
function counted(locale: string, forms: { one: string; other: string }, count: number): string {
  const form = new Intl.PluralRules(locale).select(count) === "one" ? forms.one : forms.other;
  return form.replaceAll("{count}", new Intl.NumberFormat(locale).format(count));
}

function Results({
  results,
  action,
  exportAction,
  confirmWord,
  locale,
  texts,
}: {
  results: PrivacyResults;
  action: FormAction;
  exportAction: string;
  confirmWord: string;
  locale: string;
  texts: PrivacyTexts;
}) {
  const [leadIds, setLeadIds] = useState<ReadonlySet<string>>(new Set());
  const [conversationIds, setConversationIds] = useState<ReadonlySet<string>>(new Set());
  const t = texts.results;
  if (results.leads.length + results.conversations.length === 0) {
    return (
      <Card title={t.title}>
        {results.truncated && <InlineAlert tone="warn">{t.truncated}</InlineAlert>}
        <EmptyState>{t.empty}</EmptyState>
      </Card>
    );
  }
  const chosen = leadIds.size + conversationIds.size;
  const contacts = counted(locale, texts.counts.contacts, leadIds.size);
  const conversations = counted(locale, texts.counts.conversations, conversationIds.size);
  const hidden = (
    <>
      {[...leadIds].map((id) => (
        <input key={id} type="hidden" name="leadIds" value={id} />
      ))}
      {[...conversationIds].map((id) => (
        <input key={id} type="hidden" name="conversationIds" value={id} />
      ))}
    </>
  );

  return (
    <>
      <Card title={t.title} aside={<span aria-live="polite">{fill(t.selected, { contacts, conversations })}</span>}>
        <div className={styles.stack}>
          <p className={styles.note}>{t.intro}</p>
          {results.truncated && <InlineAlert tone="warn">{t.truncated}</InlineAlert>}
        </div>
      </Card>
      {results.leads.length > 0 && <CandidateTable rows={results.leads} chosen={leadIds} onChange={setLeadIds} texts={t.leads} newTab={t.newTab} />}
      {results.conversations.length > 0 && (
        <CandidateTable rows={results.conversations} chosen={conversationIds} onChange={setConversationIds} texts={t.conversations} newTab={t.newTab} />
      )}
      <Card title={texts.actions.title}>
        {chosen === 0 ? (
          <p className={styles.note}>{texts.actions.none}</p>
        ) : (
          <div className={styles.actions}>
            <form method="post" action={exportAction} className={styles.action}>
              {hidden}
              <Button type="submit" variant="secondary" icon="arrow">
                {texts.actions.export}
              </Button>
              <span className={styles.help}>{texts.actions.exportHelp}</span>
            </form>
            <EraseDialog action={action} hidden={hidden} confirmWord={confirmWord} contacts={contacts} conversations={conversations} texts={texts.actions.erase} />
          </div>
        )}
      </Card>
    </>
  );
}

function CandidateTable({
  rows,
  chosen,
  onChange,
  texts,
  newTab,
}: {
  rows: Candidate[];
  chosen: ReadonlySet<string>;
  onChange: (next: ReadonlySet<string>) => void;
  texts: ListTexts;
  newTab: string;
}) {
  const all = chosen.size === rows.length;
  const toggle = (id: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(id);
    else next.delete(id);
    onChange(next);
  };
  const c = texts.columns;
  const columns: Array<Column<Candidate>> = [
    {
      key: "select",
      header: (
        <Checkbox
          label={<span className="bc-sr-only">{texts.selectAll}</span>}
          checked={all}
          onChange={(event) => onChange(event.target.checked ? new Set(rows.map((row) => row.id)) : new Set())}
        />
      ),
      render: (row) => (
        <Checkbox
          // Two rows of one bot differ by their date and reasons: the name says which is which.
          label={<span className="bc-sr-only">{[texts.select, row.bot, row.date ?? texts.noMessages, row.reasons.join(", ")].filter(Boolean).join(" · ")}</span>}
          checked={chosen.has(row.id)}
          onChange={(event) => toggle(row.id, event.target.checked)}
        />
      ),
    },
    { key: "bot", header: c.bot, render: (row) => row.bot, emphasis: true },
    { key: "client", header: c.client, render: (row) => row.client },
    { key: "date", header: c.date, render: (row) => (row.date === undefined ? (texts.noMessages ?? null) : <span className={styles.date}>{row.date}</span>) },
    {
      key: "reasons",
      header: c.reasons,
      render: (row) => (
        <ul className={styles.reasons}>
          {row.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ),
    },
    {
      key: "open",
      header: c.open,
      render: (row) => (
        // A new tab on purpose: the admin checks the record without losing the selection.
        <a href={row.href} target="_blank" rel="noopener" className={styles.link}>
          {texts.open}
          <span className="bc-sr-only"> {newTab}</span>
        </a>
      ),
    },
  ];
  return (
    <Card title={texts.title} flush>
      <Table caption={texts.caption} captionHidden columns={columns} rows={rows} rowKey={(row) => row.id} />
    </Card>
  );
}

function EraseDialog({
  action,
  hidden,
  confirmWord,
  contacts,
  conversations,
  texts,
}: {
  action: FormAction;
  hidden: ReactNode;
  confirmWord: string;
  contacts: string;
  conversations: string;
  texts: PrivacyTexts["actions"]["erase"];
}) {
  const [typed, setTyped] = useState("");
  const matches = typed.trim() === confirmWord;
  return (
    <div className={styles.action}>
      <Dialog
        trigger={{ label: texts.trigger, variant: "danger" }}
        title={texts.title}
        description={fill(texts.description, { contacts, conversations })}
        closeLabel={texts.close}
      >
        <form action={action} className={styles.dialogForm}>
          <Hidden values={{ intent: "erase" }} />
          {hidden}
          <Field label={fill(texts.label, { word: confirmWord })} help={texts.help}>
            {(p) => <Input {...p} name="confirm" autoComplete="off" spellCheck={false} value={typed} onChange={(event) => setTyped(event.target.value)} />}
          </Field>
          <div className={styles.dialogActions}>
            <SubmitButton variant="danger" pendingLabel={texts.pending} disabled={!matches} disabledReason={texts.disabled}>
              {texts.confirm}
            </SubmitButton>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

function Report({ report, action, locale, texts: all }: { report: ErasureView; action: FormAction; locale: string; texts: PrivacyTexts }) {
  const texts = all.report;
  return (
    <>
      <Card
        title={texts.title}
        footer={
          <form action={action}>
            <Hidden values={{ intent: "reset" }} />
            <Button type="submit" variant="ink" icon="refresh">
              {texts.again}
            </Button>
          </form>
        }
      >
        <p>{erasedText(report, locale, all)}</p>
      </Card>
      <Card title={texts.outsideTitle} aside={texts.outsideMeta}>
        <ul className={styles.facts}>
          {report.delivered !== "" && <li>{fill(texts.delivered, { list: report.delivered })}</li>}
          {report.possible !== "" && <li>{fill(texts.possible, { list: report.possible })}</li>}
          {report.delivered === "" && report.possible === "" && <li>{texts.noDelivered}</li>}
          <li>{report.external === "" ? texts.noExternal : fill(texts.external, { list: report.external })}</li>
          <li>{texts.providers}</li>
          <li>{texts.backups}</li>
          <li>{texts.idRecords}</li>
          <li>{texts.browserSession}</li>
        </ul>
      </Card>
    </>
  );
}
