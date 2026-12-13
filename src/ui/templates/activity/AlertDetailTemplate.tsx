import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { StatusPill } from "../../feedback/StatusPill";
import { PageHeader } from "../../layout/PageHeader";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import type { ActivityLevel } from "./ActivityTemplate";
import styles from "./alert.module.css";

export type AlertDetailTexts = {
  back: string;
  factsTitle: string;
  labels: {
    level: string;
    client: string;
    bot: string;
    source: string;
    detail: string;
    occurrences: string;
    firstReceived: string;
    lastReceived: string;
    declaredAt: string;
    url: string;
  };
  levels: Record<ActivityLevel, string>;
  /** The alert names no bot. */
  noBot: string;
  /** Read after the execution link. */
  newTab: string;
  /** Takes `{host}`: the host the link really goes to. */
  host: string;
  retention: string;
  /** Read for a missing value. */
  missing: string;
  delete: { trigger: string; title: string; description: string; confirm: string };
  cancel: string;
};

/** A time, preformatted, with its ISO form for `<time dateTime>`. */
export type AlertTime = { text: string; dateTime: string };

export type AlertDetailTemplateProps = {
  /** What the outside system sent, as it sent it: title, source and detail are shown in their own direction. */
  title: string;
  source: string;
  detail: string | null;
  level: ActivityLevel;
  /** The client's name and page; a client that did not resolve shows its id, without a link. */
  client: { name: string; href?: string };
  /** null when the alert names no bot. */
  bot: { name: string; href?: string } | null;
  /** Preformatted count of the alerts grouped into this one. */
  occurrences: string;
  firstReceived: AlertTime;
  lastReceived: AlertTime;
  declaredAt: AlertTime | null;
  /**
   * The execution's URL: a link when it is http or https, with the host it really goes to beside it (a URL such as
   * `https://n8n.example.com@evil.example/` shows `evil.example`); as text otherwise.
   */
  url: { href: string; host: string } | { text: string } | null;
  backHref: string;
  deleteAction: FormAction;
  texts: AlertDetailTexts;
};

const PILL = { error: "danger", warn: "warn", info: "neutral" } as const;

/** Free text from the alert: the browser picks its direction and isolates it from what surrounds it. */
function Sent({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span dir="auto" className={className === undefined ? styles.sent : `${styles.sent} ${className}`}>
      {children}
    </span>
  );
}

/** A client or a bot: its page when known, else its name (or id) as text. */
function named(value: { name: string; href?: string }): ReactNode {
  return value.href === undefined ? (
    value.name
  ) : (
    <Link href={value.href} className={styles.link}>
      {value.name}
    </Link>
  );
}

function Time({ time }: { time: AlertTime }) {
  return (
    <time dateTime={time.dateTime} className={styles.nowrap}>
      {time.text}
    </time>
  );
}

/**
 * One alert an automation of the operator sent (`POST /api/alerts`), with everything it says. Admin only: no client
 * user sees alerts. Deleting it leaves its row in Activity, which then says it was deleted.
 */
export function AlertDetailTemplate(props: AlertDetailTemplateProps) {
  const { texts, client, bot, url } = props;
  const l = texts.labels;
  const missing = (
    <span className={styles.missing}>
      <span aria-hidden="true">—</span>
      <span className="bc-sr-only">{texts.missing}</span>
    </span>
  );

  let link: ReactNode = missing;
  if (url !== null && "href" in url) {
    link = (
      <span className={styles.stack}>
        <a href={url.href} target="_blank" rel="noopener noreferrer" className={styles.url} dir="auto">
          {url.href}
          <span className="bc-sr-only"> {texts.newTab}</span>
        </a>
        <span className={styles.host}>{fill(texts.host, { host: url.host })}</span>
      </span>
    );
  } else if (url !== null) {
    link = <Sent className={styles.url}>{url.text}</Sent>;
  }

  const facts: Array<{ label: string; value: ReactNode; wide?: boolean }> = [
    { label: l.client, value: named(client) },
    { label: l.bot, value: bot === null ? <span className={styles.missing}>{texts.noBot}</span> : named(bot) },
    { label: l.source, value: <Sent>{props.source}</Sent> },
    { label: l.detail, value: props.detail === null ? missing : <Sent className={styles.detail}>{props.detail}</Sent>, wide: true },
    { label: l.url, value: link, wide: true },
    { label: l.occurrences, value: <span className={styles.num}>{props.occurrences}</span> },
    { label: l.firstReceived, value: <Time time={props.firstReceived} /> },
    { label: l.lastReceived, value: <Time time={props.lastReceived} /> },
    { label: l.declaredAt, value: props.declaredAt === null ? missing : <Time time={props.declaredAt} /> },
  ];

  return (
    <>
      <div>
        <Button variant="ink" href={props.backHref} icon="chevron-left">
          {texts.back}
        </Button>
      </div>
      <PageHeader
        title={<Sent className={styles.title}>{props.title}</Sent>}
        status={
          <StatusPill tone={PILL[props.level]}>
            <span className="bc-sr-only">{l.level}: </span>
            {texts.levels[props.level]}
          </StatusPill>
        }
        subtitle={<Sent>{props.source}</Sent>}
        aside={
          <ConfirmDialog
            trigger={{ label: texts.delete.trigger, variant: "danger" }}
            title={texts.delete.title}
            description={texts.delete.description}
            confirmLabel={texts.delete.confirm}
            cancelLabel={texts.cancel}
            destructive
            action={props.deleteAction}
          />
        }
      />
      <Card title={texts.factsTitle} footer={<p className={styles.note}>{texts.retention}</p>}>
        <dl className={styles.facts}>
          {facts.map((fact) => (
            <div key={fact.label} className={fact.wide ? styles.wide : undefined}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </>
  );
}