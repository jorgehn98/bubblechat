import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { cx } from "../../cx";
import { Card } from "../../data/Card";
import { Pagination } from "../../data/Pagination";
import type { PageControl } from "../../data/Pagination";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import { Hidden } from "../Hidden";
import styles from "./activity.module.css";

export type ActivityLevel = "error" | "warn" | "info";

type Option = { value: string; label: string };

/**
 * What a row is about. The panel only links the types that have a page (bot, conversation, lead, document, tool,
 * mcp_server, client); any other type, or one whose record is gone, comes without `href` and shows as plain text.
 */
export type ActivitySubject = {
  /** The type's name as a word, preformatted: "Bot", "Conversación". */
  type: string;
  /** The id as stored, or its short form: ids are the only thing the log keeps about a subject. */
  id: string;
  href?: string;
  /**
   * What the subject's own core says it is, read for the page and shown instead of the id: an alert's title, or the
   * words for one that no longer exists (`gone`, in grey). Text an outside system sent: it is read in its own direction.
   */
  name?: string;
  /** A line under the name: an alert's source. */
  meta?: string;
  gone?: boolean;
};

export type EventRow = {
  id: string;
  /** Preformatted, e.g. "hoy 10:42". */
  time: string;
  /** ISO, for `<time dateTime>`. */
  dateTime: string;
  level: ActivityLevel;
  /** The code's readable label; when the catalogue has none, the raw code again. */
  label: string;
  /** The raw event code, e.g. `tools.call_failed`. */
  code: string;
  /** The client's name; an event of the instance itself has none and shows the grey dash. */
  client?: string;
  /** The client's page, when its name is known: a client that did not resolve is text (its page would be a 404). */
  clientHref?: string;
  subject?: ActivitySubject;
  /** Ids and codes only, never free text: the log does not keep any. */
  data: Array<{ key: string; value: string }>;
};

/**
 * Who changed something. `system` is a job and `deleted` a user that no longer exists; both read from the
 * texts, so the caller passes no name for them.
 */
export type ChangeActor = (
  | { kind: "user"; name: string }
  | { kind: "system" }
  | { kind: "deleted" }
) & {
  /** Shown under the name, in mono: the id of a job or of a user that no longer exists, who have no name to tell them apart. */
  id?: string;
  /** Where the name leads: the log filtered to this actor. */
  href?: string;
};

export type ChangeRow = {
  id: string;
  time: string;
  dateTime: string;
  actor: ChangeActor;
  /** The action's readable label; when the catalogue has none, the raw code again. */
  label: string;
  /** The raw audit action, e.g. `bots.update`. */
  code: string;
  subject?: ActivitySubject;
  /** The names of the fields that changed, never their values. Empty for an action that has none. */
  fields: string[];
  /** Internal hosts the change added and removed: the one value the log keeps. */
  hostsAdded?: string[];
  hostsRemoved?: string[];
};

export type EventFilters = {
  /** Current `level` value: "" | error | warn | info. */
  level: string;
  /** Options start with the "all clients" one (value ""), which the caller words. */
  client: { options: Option[]; value: string };
  /** The event code's prefix, i.e. the core that wrote it. Options start with the "all" one. */
  core: { options: Option[]; value: string };
  /** `YYYY-MM-DD`, the date inputs' own format. */
  from?: string;
  to?: string;
};

export type ChangeFilters = {
  client: { options: Option[]; value: string };
  /**
   * Users by name, plus `system` for the jobs; or, when the panel cannot list its users, the kinds of actor. Options start
   * with the "all" one. `name` is the query parameter (default "actor").
   */
  actor: { options: Option[]; value: string; name?: string };
  /** An actor chosen from the table, not from the select: its chip, with the link that removes it. */
  actorChip?: { text: string; removeLabel: string; removeHref: string };
  /** The subject types as words. Options start with the "all" one. */
  subjectType: { options: Option[]; value: string };
  from?: string;
  to?: string;
};

export type ActivityTexts = {
  title: string;
  subtitle?: string;
  tabsLabel: string;
  tabs: { events: string; changes: string };
  levels: Record<ActivityLevel, string>;
  filters: {
    label: string;
    level: string;
    /** First option of the level select. */
    allLevels: string;
    client: string;
    core: string;
    actor: string;
    subjectType: string;
    from: string;
    to: string;
    apply: string;
    /** A note under the form, e.g. that the days count in UTC. */
    daysHelp?: string;
  };
  events: {
    title: string;
    columns: { time: string; level: string; event: string; client: string; subject: string; data: string };
    /** Nothing has been recorded yet. */
    empty: string;
    /** Events exist, but none match the filters. */
    noResults: string;
  };
  changes: {
    title: string;
    columns: { time: string; actor: string; action: string; subject: string; fields: string };
    /** Before the list of internal hosts a change added or removed. */
    hostsAdded: string;
    hostsRemoved: string;
    empty: string;
    noResults: string;
  };
  actor: { system: string; deleted: string };
  /** Read for a missing value in a cell. */
  missing: string;
  clearFilters: string;
  /** What failed to load, shown inside the table's card with the retry link. */
  error: { message: string; retry: string };
};

type Common = {
  /** The two tabs as links; the current one is the `tab` prop's. */
  hrefs: { events: string; changes: string };
  /** Where the filter form is sent (GET). */
  filterAction: string;
  /** Other query parameters to keep, as hidden inputs: the tab, when it is not the default. A new filter starts again from the first page, so no cursor. */
  hidden?: Record<string, string>;
  /** A filter is applied: the empty table says "no results" and offers to clear them. */
  filtered?: boolean;
  clearFiltersHref: string;
  /**
   * Cursor pagination as links that carry the cursor in the query. A cursor has no page number, so `status` says
   * how many rows this page holds and how many there are in total ("25 en esta página · 82 en total"), not
   * "page 2 of 4". Hidden without rows.
   */
  pagination?: { label: string; status: string; previous: PageControl; next: PageControl };
  /** The read failed: the card shows the message with a retry link (the current URL) instead of the table. */
  error?: { retryHref: string };
  texts: ActivityTexts;
};

/**
 * The admin's `/activity`: the events log (errors and warnings of the whole instance) and the change log
 * (who changed what, and when), as two tabs. Rows, labels, times and names arrive preformatted; the page
 * shows nothing the log does not hold (ids, codes and field names). Admin only: no client user sees it.
 */
export type ActivityTemplateProps = Common &
  (
    | { tab: "events"; rows: EventRow[]; filters: EventFilters }
    | { tab: "changes"; rows: ChangeRow[]; filters: ChangeFilters }
  );

export function ActivityTemplate(props: ActivityTemplateProps) {
  const { texts, tab, hrefs } = props;
  const body = tab === "events" ? <EventsBody {...props} /> : <ChangesBody {...props} />;
  const f = texts.filters;
  return (
    <>
      <PageHeader title={texts.title} subtitle={texts.subtitle} />
      <LinkTabs
        label={texts.tabsLabel}
        tabs={[
          { href: hrefs.events, label: texts.tabs.events, current: tab === "events" },
          { href: hrefs.changes, label: texts.tabs.changes, current: tab === "changes" },
        ]}
      />
      <div className={styles.filters}>
        <form
          // The inputs are uncontrolled: a new filter state (a "clear filters" link keeps the same form on a client navigation) remounts them so their defaults apply again.
          key={filterKey(props)}
          action={props.filterAction}
          method="get"
          className={styles.filterForm}
          aria-label={f.label}
        >
          {tab === "events" ? <EventFields filters={props.filters} texts={texts} /> : <ChangeFields filters={props.filters} texts={texts} />}
          <Hidden values={props.hidden} />
          <Button type="submit" className={styles.apply}>
            {f.apply}
          </Button>
        </form>
        {f.daysHelp !== undefined && <p className={styles.help}>{f.daysHelp}</p>}
        {tab === "changes" && props.filters.actorChip !== undefined && (
          <p className={styles.chip}>
            <span>{props.filters.actorChip.text}</span>
            <Button variant="ink" size="sm" icon="x" href={props.filters.actorChip.removeHref}>
              {props.filters.actorChip.removeLabel}
            </Button>
          </p>
        )}
      </div>
      {body}
    </>
  );
}

/** What the filter form shows: the tab and the value of each control, so a different one gives a fresh form. */
function filterKey(props: ActivityTemplateProps): string {
  const { filters } = props;
  const values =
    props.tab === "events"
      ? [props.filters.level, props.filters.client.value, props.filters.core.value]
      : [props.filters.client.value, props.filters.actor.value, props.filters.subjectType.value];
  return [props.tab, ...values, filters.from ?? "", filters.to ?? ""].join("|");
}

function SelectField({ label, name, filter }: { label: string; name: string; filter: { options: Option[]; value: string } }) {
  return (
    <Field className={styles.filter} label={label}>
      {(p) => (
        <Select {...p} name={name} defaultValue={filter.value}>
          {filter.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

function DateFields({ from, to, texts }: { from?: string; to?: string; texts: ActivityTexts }) {
  return (
    <>
      <Field className={styles.filter} label={texts.filters.from}>
        {(p) => <Input {...p} type="date" name="from" defaultValue={from} />}
      </Field>
      <Field className={styles.filter} label={texts.filters.to}>
        {(p) => <Input {...p} type="date" name="to" defaultValue={to} />}
      </Field>
    </>
  );
}

function EventFields({ filters, texts }: { filters: EventFilters; texts: ActivityTexts }) {
  const f = texts.filters;
  const level: Option[] = [
    { value: "", label: f.allLevels },
    ...(["error", "warn", "info"] as const).map((l) => ({ value: l, label: texts.levels[l] })),
  ];
  return (
    <>
      <SelectField label={f.level} name="level" filter={{ options: level, value: filters.level }} />
      <SelectField label={f.client} name="client" filter={filters.client} />
      <SelectField label={f.core} name="core" filter={filters.core} />
      <DateFields from={filters.from} to={filters.to} texts={texts} />
    </>
  );
}

function ChangeFields({ filters, texts }: { filters: ChangeFilters; texts: ActivityTexts }) {
  const f = texts.filters;
  return (
    <>
      <SelectField label={f.client} name="client" filter={filters.client} />
      <SelectField label={f.actor} name={filters.actor.name ?? "actor"} filter={filters.actor} />
      <SelectField label={f.subjectType} name="subjectType" filter={filters.subjectType} />
      <DateFields from={filters.from} to={filters.to} texts={texts} />
    </>
  );
}

function Actor({ actor, texts }: { actor: ChangeActor; texts: ActivityTexts }) {
  // A job and a deleted user are not people: grey, and named by the texts.
  const name = actor.kind === "user" ? actor.name : actor.kind === "system" ? texts.actor.system : texts.actor.deleted;
  const text = actor.href === undefined ? name : <Link href={actor.href} className={styles.link}>{name}</Link>;
  return (
    <span className={styles.stack}>
      <span className={actor.kind === "user" ? styles.actor : styles.muted}>{text}</span>
      {actor.id !== undefined && <code className={styles.code}>{actor.id}</code>}
    </span>
  );
}

const PILL = { error: "danger", warn: "warn", info: "neutral" } as const;

function Time({ row }: { row: { time: string; dateTime: string } }) {
  return (
    <time dateTime={row.dateTime} className={styles.time}>
      {row.time}
    </time>
  );
}

/** A readable label over the raw code: the label to read, the code to search for. */
function Named({ label, code }: { label: string; code: string }) {
  return (
    <span className={styles.stack}>
      <span>{label}</span>
      {/* When the catalogue had no label the caller passes the code as the label: once is enough. */}
      {label !== code && <code className={styles.code}>{code}</code>}
    </span>
  );
}

function Subject({ subject }: { subject?: ActivitySubject }) {
  if (subject === undefined) return null;
  const { name } = subject;
  // An id is ours and a word; a name may be any text in any script, so the browser picks its direction and isolates it.
  const dir = name === undefined ? undefined : "auto";
  return (
    <span className={styles.stack}>
      <span className={styles.subjectType}>{subject.type}</span>
      {subject.href === undefined ? (
        <span className={name === undefined ? styles.id : cx(styles.name, subject.gone && styles.gone)} dir={dir}>
          {name ?? subject.id}
        </span>
      ) : (
        <Link href={subject.href} className={name === undefined ? styles.idLink : styles.nameLink} dir={dir}>
          {name ?? subject.id}
        </Link>
      )}
      {subject.meta !== undefined && (
        <span className={styles.meta} dir="auto">
          {subject.meta}
        </span>
      )}
    </span>
  );
}

function Panel<Row extends { id: string }>({
  title,
  rows,
  columns,
  empty,
  props,
}: {
  title: string;
  rows: Row[];
  columns: Array<Column<Row>>;
  empty: ReactNode;
  props: Common;
}) {
  const { pagination, error, texts } = props;
  return (
    <Card
      title={title}
      flush={error === undefined}
      footer={
        pagination && error === undefined && rows.length > 0 ? (
          <Pagination label={pagination.label} status={pagination.status} previous={pagination.previous} next={pagination.next} />
        ) : undefined
      }
    >
      {error === undefined ? (
        <Table
          caption={title}
          captionHidden
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          empty={empty}
          missingLabel={texts.missing}
        />
      ) : (
        <InlineAlert
          tone="danger"
          action={
            <Button size="sm" href={error.retryHref}>
              {texts.error.retry}
            </Button>
          }
        >
          {texts.error.message}
        </InlineAlert>
      )}
    </Card>
  );
}

function emptyState(props: Common, text: string, noResults: string) {
  return props.filtered ? (
    <EmptyState
      action={
        <Button variant="ink" href={props.clearFiltersHref} iconEnd="arrow">
          {props.texts.clearFilters}
        </Button>
      }
    >
      {noResults}
    </EmptyState>
  ) : (
    <EmptyState>{text}</EmptyState>
  );
}

function EventsBody(props: Common & { rows: EventRow[] }) {
  const { texts, rows } = props;
  const c = texts.events.columns;
  const columns: Array<Column<EventRow>> = [
    { key: "time", header: c.time, render: (r) => <Time row={r} /> },
    {
      key: "level",
      header: c.level,
      render: (r) => <StatusPill tone={PILL[r.level]}>{texts.levels[r.level]}</StatusPill>,
    },
    { key: "event", header: c.event, emphasis: true, render: (r) => <Named label={r.label} code={r.code} /> },
    {
      key: "client",
      header: c.client,
      render: (r) =>
        r.client === undefined || r.clientHref === undefined ? (
          r.client
        ) : (
          <Link href={r.clientHref} className={styles.link}>
            {r.client}
          </Link>
        ),
    },
    { key: "subject", header: c.subject, render: (r) => <Subject subject={r.subject} /> },
    {
      key: "data",
      header: c.data,
      render: (r) =>
        r.data.length === 0 ? null : (
          <ul className={styles.pairs}>
            {r.data.map((d) => (
              <li key={d.key}>
                {d.key}: <span className={styles.value}>{d.value}</span>
              </li>
            ))}
          </ul>
        ),
    },
  ];
  return (
    <Panel
      title={texts.events.title}
      rows={rows}
      columns={columns}
      empty={emptyState(props, texts.events.empty, texts.events.noResults)}
      props={props}
    />
  );
}

function ChangesBody(props: Common & { rows: ChangeRow[] }) {
  const { texts, rows } = props;
  const c = texts.changes.columns;
  const columns: Array<Column<ChangeRow>> = [
    { key: "time", header: c.time, render: (r) => <Time row={r} /> },
    {
      key: "actor",
      header: c.actor,
      render: (r) => <Actor actor={r.actor} texts={texts} />,
    },
    { key: "action", header: c.action, emphasis: true, render: (r) => <Named label={r.label} code={r.code} /> },
    { key: "subject", header: c.subject, render: (r) => <Subject subject={r.subject} /> },
    {
      key: "fields",
      header: c.fields,
      render: (r) =>
        r.fields.length === 0 ? null : (
          <ul className={styles.pairs}>
            {r.fields.map((field) => (
              <li key={field}>{field}</li>
            ))}
            {(["hostsAdded", "hostsRemoved"] as const).map((key) =>
              r[key] === undefined ? null : (
                <li key={key}>
                  {texts.changes[key]}: <span className={styles.value}>{r[key].join(", ")}</span>
                </li>
              ),
            )}
          </ul>
        ),
    },
  ];
  return (
    <Panel
      title={texts.changes.title}
      rows={rows}
      columns={columns}
      empty={emptyState(props, texts.changes.empty, texts.changes.noResults)}
      props={props}
    />
  );
}
