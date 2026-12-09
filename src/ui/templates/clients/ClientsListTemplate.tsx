import Link from "next/link";
import { useId } from "react";
import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Input } from "../../controls/Input";
import { Card } from "../../data/Card";
import { Coat } from "../../data/Coat";
import { Pagination } from "../../data/Pagination";
import type { PageControl } from "../../data/Pagination";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { EmptyState } from "../../feedback/EmptyState";
import { Skeleton } from "../../feedback/Skeleton";
import { StatusPill } from "../../feedback/StatusPill";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import styles from "./clients.module.css";

export type ClientRow = {
  id: string;
  name: string;
  /** Validated by Coat; an invalid value shows a neutral swatch. */
  coat: string;
  href: string;
  status: "active" | "archived";
  /** The names of some of the client's bots (at most a few); null while there is no data (the cell shows the missing-value dash). */
  bots: string[] | null;
  /** Bots beyond the names listed: shown as "+N" after them and added to the count. */
  botsMore?: number;
  /** Counts arrive preformatted by the platform i18n; null while there is no data. */
  users: string | null;
  conversations30d: string | null;
  /** Preformatted by the platform i18n. */
  created: string;
};

export type ClientsListTexts = {
  title: string;
  newClient: string;
  tableTitle: string;
  columns: { client: string; status: string; bots: string; users: string; conversations30d: string; created: string };
  status: { active: string; archived: string };
  filtersLabel: string;
  searchLabel: string;
  searchPlaceholder: string;
  search: string;
  /** Read for a missing value in a cell. */
  missing: string;
  /** No client at all yet: when it fills up, and the first action. */
  empty: string;
  emptyAction: string;
  /** The filters match nothing (already includes the query, if any). */
  noResults: string;
  clearFilters: string;
};

export type ClientsListTemplateProps = {
  texts: ClientsListTexts;
  /** One line with counts, preformatted. */
  subtitle: string;
  newClientHref: string;
  /** Optional Finding (one per screen) with its primary action. */
  finding?: ReactNode;
  rows: ClientRow[];
  /** False when the instance has no client at all (first use), whatever the filters. */
  hasClients: boolean;
  /** Right of the table title, e.g. "4 clientes". */
  meta?: string;
  filters: {
    /** GET target of the search form. */
    action: string;
    query?: string;
    /** Kept by the search form, e.g. the status filter. */
    hidden?: Record<string, string>;
    /** Active / Archived / All, as route tabs. */
    statusTabs: Array<{ href: string; label: string; current?: boolean }>;
    clearHref: string;
  };
  pagination?: { label: string; status: string; previous: PageControl; next: PageControl };
  loading?: boolean;
};

export function ClientsListTemplate({
  texts,
  subtitle,
  newClientHref,
  finding,
  rows,
  hasClients,
  meta,
  filters,
  pagination,
  loading = false,
}: ClientsListTemplateProps) {
  const searchId = useId();
  const columns: Array<Column<ClientRow>> = [
    {
      key: "client",
      header: texts.columns.client,
      skeleton: "70%",
      render: (c) => (
        <span className={styles.who}>
          <Coat color={c.coat} size="lg" />
          <span className={styles.whoText}>
            <Link href={c.href} className={styles.name}>
              {c.name}
            </Link>
            {c.bots !== null && c.bots.length > 0 && (
              <small>
                {c.bots.join(" · ")}
                {(c.botsMore ?? 0) > 0 && ` +${c.botsMore}`}
              </small>
            )}
          </span>
        </span>
      ),
    },
    {
      key: "status",
      header: texts.columns.status,
      skeleton: "8ch",
      render: (c) =>
        c.status === "active" ? (
          <StatusPill tone="ok">{texts.status.active}</StatusPill>
        ) : (
          <StatusPill tone="neutral">{texts.status.archived}</StatusPill>
        ),
    },
    { key: "bots", header: texts.columns.bots, numeric: true, skeleton: "2ch", render: (c) => (c.bots === null ? null : c.bots.length + (c.botsMore ?? 0)) },
    { key: "users", header: texts.columns.users, numeric: true, skeleton: "2ch", render: (c) => c.users },
    {
      key: "conversations",
      header: texts.columns.conversations30d,
      numeric: true,
      skeleton: "3ch",
      render: (c) => c.conversations30d,
    },
    {
      key: "created",
      header: texts.columns.created,
      align: "end",
      skeleton: "10ch",
      render: (c) => <span className={styles.date}>{c.created}</span>,
    },
  ];

  const empty = hasClients ? (
    <EmptyState
      action={
        <Button variant="ink" href={filters.clearHref} iconEnd="arrow">
          {texts.clearFilters}
        </Button>
      }
    >
      {texts.noResults}
    </EmptyState>
  ) : (
    <EmptyState
      action={
        // The finding carries the screen's primary (DESIGN §15): with one, the first action is a secondary.
        <Button variant={finding === undefined ? "primary" : "secondary"} href={newClientHref} icon="plus">
          {texts.emptyAction}
        </Button>
      }
    >
      {texts.empty}
    </EmptyState>
  );

  return (
    <>
      <PageHeader
        title={texts.title}
        subtitle={loading ? <Skeleton width="40%" /> : subtitle}
        aside={
          // With no client yet, the empty state carries the first action instead.
          hasClients || loading ? (
            <Button href={newClientHref} icon="plus">
              {texts.newClient}
            </Button>
          ) : undefined
        }
      />
      {finding}
      {(hasClients || loading) && (
        <div className={styles.filters}>
          <LinkTabs label={texts.filtersLabel} tabs={filters.statusTabs} />
          <search className={styles.search}>
            <form action={filters.action} method="get" className={styles.searchForm}>
            <label htmlFor={searchId} className="bc-sr-only">
              {texts.searchLabel}
            </label>
            <Input
              id={searchId}
              type="search"
              name="q"
              defaultValue={filters.query}
              placeholder={texts.searchPlaceholder}
            />
            {Object.entries(filters.hidden ?? {}).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <Button type="submit">{texts.search}</Button>
            </form>
          </search>
        </div>
      )}
      <Card
        title={texts.tableTitle}
        aside={loading ? <Skeleton width="6ch" /> : meta}
        flush
        busy={loading}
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
          caption={texts.tableTitle}
          captionHidden
          columns={columns}
          rows={rows}
          rowKey={(c) => c.id}
          loading={loading}
          loadingRows={4}
          empty={empty}
          missingLabel={texts.missing}
        />
      </Card>
    </>
  );
}
