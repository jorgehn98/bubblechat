import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { EmptyState } from "../../feedback/EmptyState";
import { StatusPill } from "../../feedback/StatusPill";
import { PageHeader } from "../../layout/PageHeader";
import styles from "./versions.module.css";

export type VersionsListRow = {
  id: string;
  time: string;
  dateTime: string;
  actor: string;
  origin: string;
  changed: string[];
  matchesCurrent: boolean;
  href: string;
};

export type VersionsListTexts = {
  meta: string;
  title: string;
  actor: string;
  origin: string;
  changed: string;
  matchesCurrent: string;
  view: string;
  empty: string;
  previous: string;
  first: string;
};

type Props = {
  title: string;
  subtitle: string;
  backHref: string;
  backLabel: string;
  rows: VersionsListRow[];
  previousHref?: string;
  firstHref?: string;
  texts: VersionsListTexts;
};

/** Admin only: the list of an agent's configuration versions, newest first, with a cursor link to older ones. */
export function AgentVersionsListTemplate({ title, subtitle, backHref, backLabel, rows, previousHref, firstHref, texts }: Props) {
  return (
    <>
      <div>
        <Button variant="ink" href={backHref} icon="chevron-left">
          {backLabel}
        </Button>
      </div>
      <PageHeader title={title} subtitle={subtitle} />
      <Card
        title={texts.title}
        aside={texts.meta}
        flush
        footer={
          previousHref !== undefined || firstHref !== undefined ? (
            <>
              {firstHref !== undefined ? (
                <Button variant="ink" href={firstHref}>
                  {texts.first}
                </Button>
              ) : (
                <span />
              )}
              {previousHref !== undefined && (
                <Button variant="ink" href={previousHref} icon="chevron-left">
                  {texts.previous}
                </Button>
              )}
            </>
          ) : undefined
        }
      >
        {rows.length === 0 ? (
          <EmptyState>{texts.empty}</EmptyState>
        ) : (
          <ul className={styles.list}>
            {rows.map((row) => (
              <li key={row.id}>
                <div className={styles.rowHead}>
                  <time className={styles.time} dateTime={row.dateTime}>
                    {row.time}
                  </time>
                  {row.matchesCurrent && <StatusPill tone="ok">{texts.matchesCurrent}</StatusPill>}
                </div>
                <dl className={styles.meta}>
                  <div>
                    <dt>{texts.actor}</dt>
                    <dd>{row.actor}</dd>
                  </div>
                  <div>
                    <dt>{texts.origin}</dt>
                    <dd>{row.origin}</dd>
                  </div>
                </dl>
                {row.changed.length > 0 && (
                  <p className={styles.changed}>
                    <span className={styles.metaLabel}>{texts.changed}:</span> {row.changed.join(", ")}
                  </p>
                )}
                <div className={styles.rowAction}>
                  <Button variant="ink" href={row.href} iconEnd="arrow" size="sm">
                    {texts.view}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
