import Link from "next/link";

import type { Messages } from "@/platform/i18n";
import { Button } from "@/ui/controls/Button";
import { Field } from "@/ui/controls/Field";
import { Input } from "@/ui/controls/Input";
import { Select } from "@/ui/controls/Select";
import { Card } from "@/ui/data/Card";
import { Pagination } from "@/ui/data/Pagination";
import type { PageControl } from "@/ui/data/Pagination";
import { Table } from "@/ui/data/Table";
import type { Column } from "@/ui/data/Table";
import { EmptyState } from "@/ui/feedback/EmptyState";
import { InlineAlert } from "@/ui/feedback/InlineAlert";
import { StatusPill } from "@/ui/feedback/StatusPill";
import { PageHeader } from "@/ui/layout/PageHeader";
import { LinkTabs } from "@/ui/navigation/LinkTabs";

import type { ChangeRow, ClientView, EventRow, SubjectView } from "./_rows";
import styles from "./activity.module.css";

type Option = { value: string; label: string };

/** One control of the filter form: a select when it has options, else a day input. */
export type FilterField = { name: string; label: string; value: string; options?: Option[] };

export type ActivityScreenProps = {
  texts: Messages["activity"];
  tabs: Array<{ href: string; label: string; current: boolean }>;
  filters: {
    /** GET target of the filter form. */
    action: string;
    /** Kept by the form without a control: the tab and the actor filter. */
    hidden: Record<string, string>;
    fields: FilterField[];
    /** The actor filter set from the table: its name and the link that removes it. */
    actor?: { text: string; removeHref: string };
    /** Set when any filter is on. */
    clearHref?: string;
  };
  table: { kind: "events"; rows: EventRow[] } | { kind: "changes"; rows: ChangeRow[] };
  /** Right of the table title, e.g. "12 eventos"; absent when the read failed. */
  meta?: string;
  pagination?: { label: string; status: string; previous: PageControl; next: PageControl };
  /** A failed read: the message replaces the table, with a retry link. */
  error?: { retryHref: string };
};

const LEVEL_TONE = { info: "neutral", warn: "warn", error: "danger" } as const;

function Code({ children }: { children: string }) {
  return <code className={styles.code}>{children}</code>;
}

function ClientCell({ client }: { client: ClientView }) {
  const text = client.isId ? <Code>{client.text}</Code> : client.text;
  return client.href === undefined ? <>{text}</> : <Link href={client.href} className={styles.link}>{text}</Link>;
}

function SubjectCell({ subject }: { subject: SubjectView }) {
  return (
    <span className={styles.stack}>
      {subject.href === undefined ? subject.typeLabel : <Link href={subject.href} className={styles.link}>{subject.typeLabel}</Link>}
      <Code>{subject.id}</Code>
    </span>
  );
}

/** The label of a code and, under it, the code itself; the code alone when it has no label. */
function Named({ label, code }: { label: string | null; code: string }) {
  return label === null ? (
    <Code>{code}</Code>
  ) : (
    <span className={styles.stack}>
      <span className={styles.name}>{label}</span>
      <Code>{code}</Code>
    </span>
  );
}

function eventColumns(t: Messages["activity"]): Array<Column<EventRow>> {
  const c = t.events.columns;
  return [
    { key: "at", header: c.at, skeleton: "16ch", render: (r) => <span className={styles.time}>{r.at}</span> },
    {
      key: "level",
      header: c.level,
      skeleton: "8ch",
      phone: "side",
      render: (r) => <StatusPill tone={LEVEL_TONE[r.level]}>{r.levelLabel}</StatusPill>,
    },
    { key: "event", header: c.event, skeleton: "70%", phone: "title", render: (r) => <Named label={r.label} code={r.code} /> },
    { key: "client", header: c.client, skeleton: "50%", render: (r) => (r.client === null ? null : <ClientCell client={r.client} />) },
    { key: "subject", header: c.subject, skeleton: "50%", render: (r) => (r.subject === null ? null : <SubjectCell subject={r.subject} />) },
    {
      key: "data",
      header: c.data,
      skeleton: "60%",
      render: (r) => (r.data.length === 0 ? null : <span className={styles.data}>{r.data.map((pair) => <Code key={pair}>{pair}</Code>)}</span>),
    },
  ];
}

function changeColumns(t: Messages["activity"]): Array<Column<ChangeRow>> {
  const c = t.changes.columns;
  return [
    { key: "at", header: c.at, skeleton: "16ch", phone: "side", render: (r) => <span className={styles.time}>{r.at}</span> },
    {
      key: "actor",
      header: c.actor,
      skeleton: "50%",
      render: (r) => (
        <span className={styles.stack}>
          <Link href={r.actor.href} className={styles.link}>
            {r.actor.text}
          </Link>
          {r.actor.id !== undefined && <Code>{r.actor.id}</Code>}
        </span>
      ),
    },
    { key: "action", header: c.action, skeleton: "70%", phone: "title", render: (r) => <Named label={r.label} code={r.code} /> },
    { key: "client", header: c.client, skeleton: "50%", render: (r) => (r.client === null ? null : <ClientCell client={r.client} />) },
    { key: "subject", header: c.subject, skeleton: "50%", render: (r) => <SubjectCell subject={r.subject} /> },
    {
      key: "fields",
      header: c.fields,
      skeleton: "40%",
      render: (r) => (r.fields.length === 0 ? null : <span className={styles.data}>{r.fields.map((field) => <Code key={field}>{field}</Code>)}</span>),
    },
  ];
}

/**
 * The activity of the instance: events and changes, with their filters and cursor pagination. There is no
 * template for it in the kit: it follows the conversations list (tabs, filter form, then one table card).
 */
export function ActivityScreen({ texts: t, tabs, filters, table, meta, pagination, error }: ActivityScreenProps) {
  const section = t[table.kind];
  const filtered = filters.clearHref !== undefined;
  let body;
  if (error) {
    body = (
      <div className={styles.pad}>
        <InlineAlert
          action={
            <Button size="sm" href={error.retryHref} icon="refresh">
              {t.retry}
            </Button>
          }
        >
          {t.error}
        </InlineAlert>
      </div>
    );
  } else {
    const empty = (
      <EmptyState
        action={
          filters.clearHref === undefined ? undefined : (
            <Button variant="ink" href={filters.clearHref} iconEnd="arrow">
              {t.filters.clear}
            </Button>
          )
        }
      >
        {filtered ? section.noResults : section.empty}
      </EmptyState>
    );
    body =
      table.kind === "events" ? (
        <Table caption={section.title} captionHidden columns={eventColumns(t)} rows={table.rows} rowKey={(r) => String(r.id)} empty={empty} missingLabel={t.missing} />
      ) : (
        <Table caption={section.title} captionHidden columns={changeColumns(t)} rows={table.rows} rowKey={(r) => String(r.id)} empty={empty} missingLabel={t.missing} />
      );
  }

  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <div className={styles.filters}>
        <LinkTabs label={t.tabsLabel} tabs={tabs} />
        <form action={filters.action} method="get" className={styles.filterForm} aria-label={t.filters.label}>
          {filters.fields.map((field) => (
            <Field key={field.name} label={field.label}>
              {(p) =>
                field.options === undefined ? (
                  <Input {...p} type="date" name={field.name} defaultValue={field.value} />
                ) : (
                  <Select {...p} name={field.name} defaultValue={field.value}>
                    {field.options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                )
              }
            </Field>
          ))}
          {Object.entries(filters.hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <Button type="submit">{t.filters.apply}</Button>
        </form>
        <p className={styles.help}>{t.filters.daysHelp}</p>
        {filters.actor !== undefined && (
          <p className={styles.chip}>
            <span>{filters.actor.text}</span>
            <Button variant="ink" size="sm" icon="x" href={filters.actor.removeHref}>
              {t.filters.removeActor}
            </Button>
          </p>
        )}
      </div>
      <Card
        title={section.title}
        aside={meta}
        flush
        footer={
          pagination && !error && table.rows.length > 0 ? (
            <Pagination label={pagination.label} status={pagination.status} previous={pagination.previous} next={pagination.next} />
          ) : undefined
        }
      >
        {body}
      </Card>
    </>
  );
}