import { useId } from "react";

import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { Card } from "../../data/Card";
import { Pagination } from "../../data/Pagination";
import type { PageControl } from "../../data/Pagination";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Skeleton } from "../../feedback/Skeleton";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import { ConversationList } from "./ConversationList";
import type { ConversationListTexts, ConversationRow } from "./ConversationList";
import styles from "./conversations.module.css";

type Option = { value: string; label: string };

export type ConversationFilters = {
  /** The bot select: the admin's, and a client user's once a link brought a bot. */
  bot?: { options: Option[]; value: string };
  /** Left out where the list cannot be filtered by appearance (the analysis tabs). */
  appearance?: { options: Option[]; value: string };
  /** Kept by the filter form, e.g. the status tab, as hidden inputs. */
  hidden?: Record<string, string>;
  /** `YYYY-MM-DD`, the date inputs' own format. */
  from?: string;
  to?: string;
  /** What the dates count by: that the days are UTC, and what they filter when it is not what the list shows. */
  dateNote?: string;
  /** Status tabs as links: Todas / Sin resolver / Marcadas. Omit them while conversations have no status. */
  status?: Array<{ key: string; label: string; href: string; current?: boolean }>;
};

export type ConversationsListTexts = {
  title: string;
  subtitle?: string;
  listTitle: string;
  listMeta?: string;
  filters: { label: string; bot: string; appearance: string; from: string; to: string; apply: string; status?: string };
  list: ConversationListTexts;
  /** When there are none: when they will appear (or that the filters leave none). */
  empty: string;
  error: string;
  retry: string;
};

export type ConversationsListTemplateProps = {
  rows: ConversationRow[];
  filters: ConversationFilters;
  /** Where the filter form is sent (GET). Defaults to the current URL. */
  filterAction?: string;
  pagination?: { label: string; status: string; previous: PageControl; next: PageControl };
  /** Admin only: the estimated cost column. Never for client users. */
  showCost?: boolean;
  loading?: boolean;
  /** A failed load: the message replaces the list, with a retry link. */
  error?: { retryHref: string };
  /** First action of the empty state, e.g. a link to clear the filters. */
  emptyAction?: { href: string; label: string };
  texts: ConversationsListTexts;
};

/** Conversations of the instance (admin, with cost) or of one client. */
export function ConversationsListTemplate({
  rows,
  filters,
  filterAction,
  pagination,
  showCost = false,
  loading = false,
  error,
  emptyAction,
  texts,
}: ConversationsListTemplateProps) {
  const noteId = useId();
  const describedBy = filters.dateNote === undefined ? undefined : noteId;
  let content;
  if (error) {
    content = (
      <div className={styles.pad}>
        <InlineAlert
          action={
            <Button size="sm" href={error.retryHref} icon="refresh">
              {texts.retry}
            </Button>
          }
        >
          {texts.error}
        </InlineAlert>
      </div>
    );
  } else if (loading) {
    content = (
      <ul>
        {[0, 1, 2, 3].map((i) => (
          <li key={i} className={styles.skRow}>
            <Skeleton width="8ch" />
            <span className={styles.skLines}>
              <Skeleton width="70%" />
              <Skeleton width="45%" />
            </span>
          </li>
        ))}
      </ul>
    );
  } else if (rows.length === 0) {
    content = (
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
    );
  } else {
    content = <ConversationList rows={rows} texts={texts.list} showCost={showCost} />;
  }

  return (
    <>
      <PageHeader title={texts.title} subtitle={texts.subtitle} />
      <div className={styles.filters}>
        {filters.status && texts.filters.status && <LinkTabs label={texts.filters.status} tabs={filters.status} />}
        <form
          // The inputs are uncontrolled and a link that takes the filters off keeps the form mounted: other applied filters are another form, so its defaults count again.
          key={[filters.bot?.value, filters.appearance?.value, filters.from, filters.to].join("|")}
          action={filterAction}
          method="get"
          className={styles.filterForm}
          aria-label={texts.filters.label}
        >
          {filters.bot && (
            <Field label={texts.filters.bot}>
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
          {filters.appearance && (
            <Field label={texts.filters.appearance}>
              {(p) => (
                <Select {...p} name="appearance" defaultValue={filters.appearance!.value}>
                  {filters.appearance!.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <Field label={texts.filters.from}>
            {(p) => <Input {...p} aria-describedby={describedBy} type="date" name="from" defaultValue={filters.from} />}
          </Field>
          <Field label={texts.filters.to}>
            {(p) => <Input {...p} aria-describedby={describedBy} type="date" name="to" defaultValue={filters.to} />}
          </Field>
          {Object.entries(filters.hidden ?? {}).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <Button type="submit">{texts.filters.apply}</Button>
        </form>
        {filters.dateNote !== undefined && (
          <p id={noteId} className={styles.note}>
            {filters.dateNote}
          </p>
        )}
      </div>
      <Card
        title={texts.listTitle}
        aside={texts.listMeta}
        flush
        busy={loading || undefined}
        footer={
          pagination && !error && !loading ? (
            <Pagination
              label={pagination.label}
              status={pagination.status}
              previous={pagination.previous}
              next={pagination.next}
            />
          ) : undefined
        }
      >
        {content}
      </Card>
    </>
  );
}
