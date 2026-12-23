import Link from "next/link";
import { useId } from "react";

import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { cx } from "../../cx";
import { Card } from "../../data/Card";
import { CoatTag } from "../../data/Coat";
import { Pagination } from "../../data/Pagination";
import type { PageControl } from "../../data/Pagination";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { EmptyState } from "../../feedback/EmptyState";
import { ContentHeader } from "../content/ContentHeader";
import { Hidden } from "../Hidden";
import { deliveryPill } from "./delivery";
import type { ClientDelivery, DeliveryTexts, LeadDelivery, LeadScope } from "./delivery";
import styles from "./leads.module.css";

type Option = { value: string; label: string };

export type ContactRow = {
  id: string;
  /** The contact's detail page. */
  href: string;
  /** Preformatted capture date, e.g. "hoy 10:42". */
  date: string;
  /** ISO, for `<time dateTime>`. */
  dateTime: string;
  /** Shown in place of the appearance when there is a bot filter (a client user with several bots). */
  bot?: string;
  appearance: { name: string; coat: string };
  email: string;
  /** The main form fields by column key, preformatted; missing ones render the grey dash. */
  fields: Record<string, string | undefined>;
  /** A client user's row carries `delivered` or `undelivered` and nothing finer. */
  delivery: LeadDelivery | ClientDelivery;
  /** Last error code (e.g. "http_502"). Rendered for the admin only. */
  deliveryError?: string;
  /** The label of a contact left in a test conversation of the panel, e.g. "Prueba": text after the email, since the row's one pill is the delivery's. */
  test?: string;
};

export type ContactFilters = {
  /** A client user with several bots: the bot select, and the bot column instead of the appearance. */
  bot?: { options: Option[]; value: string };
  appearance: { options: Option[]; value: string };
  /** `YYYY-MM-DD`, the date inputs' own format. */
  from?: string;
  to?: string;
  /**
   * Current `delivery` value. The options depend on the scope and come from
   * the texts: admin "" | none | pending | delivered | failed; client "" | delivered | undelivered.
   */
  delivery: string;
  /** Other query parameters to keep, as hidden inputs. */
  hidden?: Record<string, string>;
};

export type ContactsListTexts = {
  title: string;
  subtitle?: string;
  back?: string;
  export: string;
  listTitle: string;
  listMeta?: string;
  filters: {
    label: string;
    bot: string;
    appearance: string;
    from: string;
    to: string;
    delivery: string;
    apply: string;
    /** A note under the form, e.g. that the days count in UTC. */
    daysHelp?: string;
    deliveryOptions: {
      admin: Record<"all" | LeadDelivery, string>;
      client: { all: string; delivered: string; undelivered: string };
    };
  };
  columns: { date: string; bot: string; appearance: string; email: string; delivery: string };
  delivery: DeliveryTexts;
  missing: string;
  /** No contacts yet: when they will appear. */
  empty: string;
  /** Contacts exist, but none match the filters. */
  noResults: string;
  clearFilters: string;
};

export type ContactsListTemplateProps = {
  /** Admin: one bot's contacts, with delivery states and error codes. Client: all their bots', delivered or not. */
  scope: LeadScope;
  rows: ContactRow[];
  /** The main fields' columns (e.g. name, phone), after date, appearance (or bot) and email. */
  columns: Array<{ key: string; label: string }>;
  filters: ContactFilters;
  /** Where the filter form is sent (GET). */
  filterAction: string;
  /** A filter is applied: the empty table says "no results" and offers to clear them. */
  filtered?: boolean;
  clearFiltersHref?: string;
  /**
   * The CSV export of what the filters show, as a GET form and not a link: a
   * link could be prefetched and export personal data. `hidden` carries the
   * filters (and the bot).
   */
  exportCsv?: { action: string; hidden?: Record<string, string> };
  /** The bot page, for the admin who came from it. */
  backHref?: string;
  /** First action of the empty state: the form editor. Rendered for the admin only. */
  emptyAction?: { href: string; label: string };
  pagination?: { label: string; status: string; previous: PageControl; next: PageControl };
  loading?: boolean;
  texts: ContactsListTexts;
};

/** Contacts left through the chat: one bot's (admin) or all of a client's bots (client user). */
export function ContactsListTemplate({
  scope,
  rows,
  columns,
  filters,
  filterAction,
  filtered = false,
  clearFiltersHref,
  exportCsv,
  backHref,
  emptyAction,
  pagination,
  loading = false,
  texts,
}: ContactsListTemplateProps) {
  const admin = scope === "admin";
  const f = texts.filters;
  const noteId = useId();
  const describedBy = f.daysHelp === undefined ? undefined : noteId;
  const deliveryOptions = admin
    ? (["all", "none", "pending", "delivered", "failed"] as const).map((k) => ({
        value: k === "all" ? "" : k,
        label: f.deliveryOptions.admin[k],
      }))
    : (["all", "delivered", "undelivered"] as const).map((k) => ({
        value: k === "all" ? "" : k,
        label: f.deliveryOptions.client[k],
      }));

  const table: Array<Column<ContactRow>> = [
    {
      key: "date",
      header: texts.columns.date,
      render: (r) => (
        <time dateTime={r.dateTime} className={styles.date}>
          {r.date}
        </time>
      ),
      skeleton: "8ch",
    },
    // Several bots: which bot answered says more than the appearance, and one column fewer keeps the table readable.
    filters.bot
      ? { key: "bot", header: texts.columns.bot, render: (r) => r.bot, skeleton: "6ch" }
      : {
          key: "appearance",
          header: texts.columns.appearance,
          render: (r) => <CoatTag color={r.appearance.coat}>{r.appearance.name}</CoatTag>,
        },
    {
      key: "email",
      header: texts.columns.email,
      emphasis: true,
      phone: "title",
      render: (r) => (
        <>
          <Link href={r.href} className={styles.email}>
            {r.email}
          </Link>
          {r.test !== undefined && <span className={styles.testTag}>{r.test}</span>}
        </>
      ),
    },
    ...columns.map((c): Column<ContactRow> => ({
      key: `f-${c.key}`,
      header: c.label,
      render: (r) => r.fields[c.key] && <span className={styles.fieldValue}>{r.fields[c.key]}</span>,
    })),
    {
      key: "delivery",
      header: texts.columns.delivery,
      phone: "side",
      render: (r) => {
        const pill = deliveryPill(r.delivery, scope, texts.delivery);
        if (!admin || r.delivery !== "failed" || r.deliveryError === undefined) return pill;
        return (
          <span className={styles.deliveryCell}>
            {pill}
            <code className={styles.code}>{r.deliveryError}</code>
          </span>
        );
      },
      skeleton: "9ch",
    },
  ];

  const empty = filtered ? (
    <EmptyState
      action={
        clearFiltersHref !== undefined && (
          <Button variant="ink" href={clearFiltersHref} iconEnd="arrow">
            {texts.clearFilters}
          </Button>
        )
      }
    >
      {texts.noResults}
    </EmptyState>
  ) : (
    <EmptyState
      action={
        admin &&
        emptyAction && (
          <Button variant="ink" href={emptyAction.href} iconEnd="arrow">
            {emptyAction.label}
          </Button>
        )
      }
    >
      {texts.empty}
    </EmptyState>
  );

  return (
    <>
      {backHref !== undefined && texts.back !== undefined && (
        <div>
          <Button variant="ink" href={backHref} icon="chevron-left">
            {texts.back}
          </Button>
        </div>
      )}
      <ContentHeader
        title={texts.title}
        subtitle={texts.subtitle}
        aside={
          exportCsv === undefined ? undefined : (
            <form action={exportCsv.action} method="get">
              <Hidden values={exportCsv.hidden} />
              <Button type="submit">{texts.export}</Button>
            </form>
          )
        }
      />
      <div className={styles.filters}>
        <form
          // The inputs are uncontrolled and a link that takes the filters off keeps the form mounted: other applied filters are another form, so its defaults count again.
          key={[filters.bot?.value, filters.appearance.value, filters.from, filters.to, filters.delivery].join("|")}
          action={filterAction}
          method="get"
          className={styles.filterForm}
          aria-label={f.label}
        >
          {filters.bot && (
            <Field className={styles.filter} label={f.bot}>
              {(p) => (
                <Select {...p} name="bot" defaultValue={filters.bot!.value}>
                  {filters.bot!.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <Field className={styles.filter} label={f.appearance}>
            {(p) => (
              <Select {...p} name="appearance" defaultValue={filters.appearance.value}>
                {filters.appearance.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field className={cx(styles.filter, styles.filterDate)} label={f.from}>
            {(p) => <Input {...p} aria-describedby={describedBy} type="date" name="from" defaultValue={filters.from} />}
          </Field>
          <Field className={cx(styles.filter, styles.filterDate)} label={f.to}>
            {(p) => <Input {...p} aria-describedby={describedBy} type="date" name="to" defaultValue={filters.to} />}
          </Field>
          <Field className={styles.filter} label={f.delivery}>
            {(p) => (
              <Select {...p} name="delivery" defaultValue={filters.delivery}>
                {deliveryOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Hidden values={filters.hidden} />
          <Button type="submit" className={styles.apply}>
            {f.apply}
          </Button>
        </form>
        {f.daysHelp !== undefined && (
          <p id={noteId} className={styles.help}>
            {f.daysHelp}
          </p>
        )}
      </div>
      <Card
        title={texts.listTitle}
        aside={texts.listMeta}
        flush
        busy={loading || undefined}
        className={styles.contacts}
        footer={
          pagination && !loading && rows.length > 0 ? (
            <Pagination
              label={pagination.label}
              status={pagination.status}
              previous={pagination.previous}
              next={pagination.next}
            />
          ) : undefined
        }
      >
        <Table
          caption={texts.listTitle}
          captionHidden
          columns={table}
          rows={rows}
          rowKey={(r) => r.id}
          rowClassName={() => styles.contactRow}
          loading={loading}
          loadingRows={5}
          empty={empty}
          missingLabel={texts.missing}
        />
      </Card>
    </>
  );
}