import Link from "next/link";
import { useId } from "react";

import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { CoatTag } from "../../data/Coat";
import { Kpi, KpiStrip } from "../../data/KpiStrip";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Skeleton } from "../../feedback/Skeleton";
import { BlockHeader } from "../../layout/BlockHeader";
import { Col, Grid } from "../../layout/Grid";
import { Missing } from "../client/Missing";
import { fill } from "../fill";
import { MonthPicker } from "../MonthPicker";
import styles from "./insights.module.css";
import { ModelMetricsCard } from "./ModelMetrics";
import type { ModelMetricsBreakdown } from "./ModelMetrics";

/** One line of a breakdown (an intent, a sentiment): its count and share, both preformatted. */
export type InsightRow = { key: string; label: string; count: string; share: string };

/** What `metrics` counts for one appearance in the month. A null figure is a missing value (a grey dash). */
export type AppearanceMetric = {
  id: string;
  name: string;
  coat: string;
  conversations: string | null;
  messages: string | null;
  contacts: string | null;
  /** Tokens of every purpose (chat, embeddings and analytics): what the bot consumed. */
  tokens: string | null;
};

export type InsightsMetrics = {
  conversations: string;
  contacts: string;
  /** The work the bot's flows said they saved, an estimate that `delta` names as such; absent when it is none. */
  timeSaved?: { label: string; value: string; delta: string };
  /** Visitor ratings of assistant answers in the month, shown as a card (not in the KPI strip); absent when there are none. */
  feedback?: { title: string; label: string; value: string; delta: string };
  appearances: AppearanceMetric[];
  total: { conversations: string; messages: string; contacts: string; tokens: string };
};

/** What `analytics.botInsights` says, worded and calculated by the page: the template does no arithmetic. */
export type InsightsAnalysis =
  | {
      state: "ready";
      /** Preformatted, e.g. "14 conversaciones analizadas". */
      analyzed: string;
      /** Resolved over resolved + unresolved: the "unclear" ones are left out of the denominator. Null when all are unclear. */
      resolvedPct: string | null;
      /** How many were left out, for the note under the figure. */
      unclear: string;
      /** Conversations with some question the bot could not answer. */
      unanswered: string;
      /** The mean from −1 to 1, in words and as a figure ("Algo positivo", "0,21"). */
      sentiment: { words: string; figure: string; rows: InsightRow[] };
      /** The closed intents, most frequent first. */
      intents: InsightRow[];
      /** The queues that ask for action, with the tab each one opens. */
      attention: {
        flagged: { count: string; href: string };
        unresolved: { count: string; href: string };
        /** `href` is the bot's page of unanswered questions; without it the row is a figure and not a link. */
        unanswered: { count: string; href?: string };
      };
    }
  /** No analytics model is set. The admin gets the link to Ajustes · Analítica; the client only a sentence. */
  | { state: "off"; settingsHref?: string }
  /** Analytics is on but nothing has been analysed yet. `minutes` is the idle time that starts an analysis. */
  | { state: "waiting"; minutes: string };

export type BotInsightsView =
  | { state: "loading" }
  /**
   * The block failed to load: it says so, in place, with a retry, above `last` (the last good view) when there is one.
   * `cost` is the admin's, which is read apart, for when there is no `last`.
   */
  | { state: "error"; retryHref: string; last?: Extract<BotInsightsView, { state: "ready" }>; cost?: string }
  /** No conversation in the month. */
  | { state: "empty"; action?: { href: string; label: string } }
  | {
      state: "ready";
      metrics: InsightsMetrics;
      analysis: InsightsAnalysis;
      /** Admin only: the month's AI cost of the bot in the instance currency; never rendered without `showCost`. */
      cost?: string;
    };

/** One source of the month's saved time: a tool of the bot, or its contacts. */
export type TimeSavedRow = {
  key: string;
  name: string;
  /** The name is the tool's own, set as code. */
  code?: boolean;
  uses: string;
  reported: string;
  /** The time, or the words that say it reported none. */
  saved: string;
};

/**
 * Admin only: where the saved time comes from. It names the bot's tools, so a client user's page gets neither the
 * rows nor these texts. It is read apart from the figures: its failure is its own.
 */
export type TimeSavedBreakdown = {
  texts: { title: string; meta: string; source: string; uses: string; reported: string; saved: string; total: string; note: string; error: string; retry: string };
} & ({ state: "ready"; rows: TimeSavedRow[]; total: { uses: string; reported: string; saved: string } } | { state: "error"; retryHref: string });

export type BotInsightsTexts = {
  filter: { label: string; month: string; apply: string };
  kpis: { conversations: string; contacts: string; resolved: string; unanswered: string; sentiment: string };
  /** `{n}` is how many "unclear" conversations were left out of the percentage. */
  resolvedNote: string;
  unansweredNote: string;
  /** "Answer feedback" card: title, label and note with `{positive}` and `{negative}` formatted counts. */
  feedback: { title: string; label: string; note: string };
  /** Under the sentiment word; `{figure}` is the mean. */
  sentimentNote: string;
  intents: { title: string; intent: string; conversations: string; share: string };
  sentiment: { title: string; sentiment: string; conversations: string; share: string };
  attention: { title: string; flagged: string; unresolved: string; unanswered: string; open: string };
  appearances: { title: string; meta: string; name: string; conversations: string; messages: string; contacts: string; tokens: string; total: string; /** What the row of no appearance holds. */ noneNote: string };
  cost: { title: string; label: string; note: string };
  /** Shown in place of the figures of a missing value. */
  missing: string;
  empty: string;
  /** What failed, with no promise of older data. */
  error: string;
  /** What failed and when the last good data was; only read when the view carries `last`. */
  errorLast: string;
  retry: string;
  /** The client's sentence when analytics is off; the admin also gets the link. */
  off: string;
  offSettings: string;
  /** `{minutes}` is the idle time that starts an analysis. */
  waiting: string;
  /** In the intents and sentiment cards while nothing is analysed (off or waiting). */
  noAnalysis: string;
};

export type BotInsightsProps = {
  /** The chosen month, e.g. "Diciembre de 2026". */
  title: string;
  /** E.g. "Meses UTC · hasta el 8 de diciembre". */
  meta?: string;
  month: { value: string; options: Array<{ value: string; label: string }>; action?: string; hidden?: Record<string, string> };
  view: BotInsightsView;
  /** Admin only: the cost figure, the saved time by tool and the link to the analytics settings. Never pass it for a client user. */
  showCost?: boolean;
  /** Absent when nothing reported any in the month. Never rendered without `showCost`. */
  timeSaved?: TimeSavedBreakdown;
  /** Admin only: the model metrics of the month, read apart; never rendered without `showCost`. */
  modelMetrics?: ModelMetricsBreakdown;
  texts: BotInsightsTexts;
};

/** The Resumen tab's month block: KPIs, intents, sentiment, what needs action and the table per appearance. */
export function BotInsights({ title, meta, month, view, showCost = false, timeSaved, modelMetrics, texts }: BotInsightsProps) {
  const headingId = useId();
  const loading = view.state === "loading";

  return (
    <section className={styles.block} aria-labelledby={headingId} aria-busy={loading || undefined}>
      <BlockHeader id={headingId} title={title} meta={meta} />
      <MonthPicker value={month.value} options={month.options} action={month.action} hidden={month.hidden} texts={texts.filter} />
      {view.state === "loading" && <Loading />}
      {view.state === "error" && (
        <>
          <InlineAlert
            action={
              <Button size="sm" href={view.retryHref} icon="refresh">
                {texts.retry}
              </Button>
            }
          >
            {view.last ? texts.errorLast : texts.error}
          </InlineAlert>
          {view.last && <Ready view={view.last} showCost={showCost} texts={texts} />}
          {!view.last && showCost && view.cost !== undefined && <CostCard cost={view.cost} texts={texts.cost} />}
        </>
      )}
      {view.state === "empty" && (
        <Card title={texts.kpis.conversations} headingLevel={3}>
          <EmptyState
            action={
              view.action && (
                <Button variant="ink" href={view.action.href} iconEnd="arrow">
                  {view.action.label}
                </Button>
              )
            }
          >
            {texts.empty}
          </EmptyState>
        </Card>
      )}
      {view.state === "ready" && <Ready view={view} showCost={showCost} texts={texts} />}
      {showCost && timeSaved !== undefined && (view.state === "ready" || view.state === "error") && <TimeSavedCard data={timeSaved} missing={texts.missing} />}
      {showCost && modelMetrics !== undefined && view.state !== "loading" && <ModelMetricsCard data={modelMetrics} />}
    </section>
  );
}

/** The admin's month cost: only rendered with `showCost`. */
function CostCard({ cost, texts }: { cost: string; texts: BotInsightsTexts["cost"] }) {
  return (
    <Card title={texts.title} headingLevel={3}>
      <dl className={styles.figure}>
        <dt>{texts.label}</dt>
        <dd>{cost}</dd>
      </dl>
      <p className={styles.note}>{texts.note}</p>
    </Card>
  );
}

/** The admin's saved time by tool, under the rest of the month: only rendered with `showCost`. */
function TimeSavedCard({ data, missing }: { data: TimeSavedBreakdown; missing: string }) {
  const t = data.texts;
  if (data.state === "error") {
    return (
      <Card title={t.title} headingLevel={3}>
        <InlineAlert
          action={
            <Button size="sm" href={data.retryHref} icon="refresh">
              {t.retry}
            </Button>
          }
        >
          {t.error}
        </InlineAlert>
      </Card>
    );
  }
  return (
    <Card title={t.title} headingLevel={3} aside={t.meta} flush footer={<p className={styles.note}>{t.note}</p>}>
      <Table
        caption={t.title}
        captionHidden
        columns={[
          { key: "name", header: t.source, render: (r: TimeSavedRow) => (r.code ? <code className={styles.code}>{r.name}</code> : r.name) },
          { key: "uses", header: t.uses, numeric: true, render: (r: TimeSavedRow) => r.uses },
          { key: "reported", header: t.reported, numeric: true, render: (r: TimeSavedRow) => r.reported },
          { key: "saved", header: t.saved, numeric: true, emphasis: true, render: (r: TimeSavedRow) => r.saved },
        ]}
        rows={data.rows}
        rowKey={(r) => r.key}
        missingLabel={missing}
        total={{ name: t.total, ...data.total }}
      />
    </Card>
  );
}

function Loading() {
  return (
    <>
      <KpiStrip cols={5} busy>
        {[0, 1, 2, 3, 4].map((i) => (
          <Kpi key={i} label={<Skeleton width="60%" />} loading main={i === 0} skeleton={{ value: "4ch", delta: "70%" }} />
        ))}
      </KpiStrip>
      <Grid>
        <Col>
          <Card title={<Skeleton width="12ch" />} headingLevel={3} busy>
            <div className={styles.skRows}>
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} width="90%" />
              ))}
            </div>
          </Card>
        </Col>
        <Col>
          <Card title={<Skeleton width="10ch" />} headingLevel={3} busy>
            <div className={styles.skRows}>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} width="80%" />
              ))}
            </div>
          </Card>
        </Col>
      </Grid>
    </>
  );
}

function Ready({ view, showCost, texts }: { view: Extract<BotInsightsView, { state: "ready" }>; showCost: boolean; texts: BotInsightsTexts }) {
  const { metrics, analysis } = view;
  const ready = analysis.state === "ready" ? analysis : undefined;

  const appearanceColumns: Array<Column<AppearanceMetric>> = [
    {
      key: "name",
      header: texts.appearances.name,
      skeleton: "16ch",
      render: (a) => <CoatTag color={a.coat}>{a.name}</CoatTag>,
    },
    { key: "conversations", header: texts.appearances.conversations, numeric: true, emphasis: true, render: (a) => a.conversations },
    { key: "messages", header: texts.appearances.messages, numeric: true, render: (a) => a.messages },
    { key: "contacts", header: texts.appearances.contacts, numeric: true, render: (a) => a.contacts },
    { key: "tokens", header: texts.appearances.tokens, numeric: true, render: (a) => a.tokens },
  ];

  const breakdown = (rows: InsightRow[], head: { first: string; conversations: string; share: string }, caption: string) => (
    <Table
      caption={caption}
      captionHidden
      columns={[
        { key: "label", header: head.first, render: (r: InsightRow) => r.label },
        { key: "count", header: head.conversations, numeric: true, emphasis: true, render: (r: InsightRow) => r.count },
        { key: "share", header: head.share, numeric: true, render: (r: InsightRow) => r.share },
      ]}
      rows={rows}
      rowKey={(r) => r.key}
      missingLabel={texts.missing}
    />
  );

  const noAnalysis = (
    <EmptyState>
      {analysis.state === "waiting" ? fill(texts.waiting, { minutes: analysis.minutes }) : texts.noAnalysis}
    </EmptyState>
  );

  return (
    <>
      <KpiStrip cols={(ready ? 5 : 2) + (metrics.timeSaved ? 1 : 0)}>
        <Kpi label={texts.kpis.conversations} value={metrics.conversations} main />
        <Kpi label={texts.kpis.contacts} value={metrics.contacts} />
        {metrics.timeSaved && <Kpi {...metrics.timeSaved} />}
        {ready && (
          <>
            <Kpi
              label={texts.kpis.resolved}
              value={ready.resolvedPct ?? <Missing label={texts.missing} />}
              unit={ready.resolvedPct === null ? undefined : "%"}
              delta={fill(texts.resolvedNote, { n: ready.unclear })}
            />
            <Kpi label={texts.kpis.unanswered} value={ready.unanswered} delta={texts.unansweredNote} />
            <Kpi
              label={texts.kpis.sentiment}
              value={<span className={styles.words}>{ready.sentiment.words}</span>}
              delta={fill(texts.sentimentNote, { figure: ready.sentiment.figure })}
            />
          </>
        )}
      </KpiStrip>
      {analysis.state === "off" && (
        <InlineAlert tone="info">
          {texts.off}
          {showCost && analysis.settingsHref !== undefined && (
            <>
              {" "}
              <Link href={analysis.settingsHref} className={styles.link}>
                {texts.offSettings}
              </Link>
            </>
          )}
        </InlineAlert>
      )}
      <Grid>
        <Col>
          <Card title={texts.intents.title} headingLevel={3} aside={ready?.analyzed} flush>
            {ready ? breakdown(ready.intents, { first: texts.intents.intent, conversations: texts.intents.conversations, share: texts.intents.share }, texts.intents.title) : noAnalysis}
          </Card>
          <Card
            title={texts.appearances.title}
            headingLevel={3}
            aside={texts.appearances.meta}
            flush
            footer={metrics.appearances.some((a) => a.id === "none") ? <p className={styles.note}>{texts.appearances.noneNote}</p> : undefined}
          >
            <Table
              caption={texts.appearances.title}
              captionHidden
              columns={appearanceColumns}
              rows={metrics.appearances}
              rowKey={(a) => a.id}
              missingLabel={texts.missing}
              total={{
                name: texts.appearances.total,
                conversations: metrics.total.conversations,
                messages: metrics.total.messages,
                contacts: metrics.total.contacts,
                tokens: metrics.total.tokens,
              }}
            />
          </Card>
        </Col>
        <Col>
          <Card title={texts.sentiment.title} headingLevel={3} flush>
            {ready ? (
              breakdown(ready.sentiment.rows, { first: texts.sentiment.sentiment, conversations: texts.sentiment.conversations, share: texts.sentiment.share }, texts.sentiment.title)
            ) : (
              noAnalysis
            )}
          </Card>
          {metrics.feedback && (
            <Card title={metrics.feedback.title} headingLevel={3}>
              <dl className={styles.figure}>
                <dt>{metrics.feedback.label}</dt>
                <dd>{metrics.feedback.value}</dd>
              </dl>
              <p className={styles.note}>{metrics.feedback.delta}</p>
            </Card>
          )}
          {ready && (
            <Card title={texts.attention.title} headingLevel={3} flush>
              <ul className={styles.attention}>
                {(
                  [
                    ["flagged", ready.attention.flagged],
                    ["unresolved", ready.attention.unresolved],
                    ["unanswered", ready.attention.unanswered],
                  ] as const
                ).map(([key, item]) => (
                  <li key={key}>
                    {item.href === undefined ? (
                      <div className={styles.row}>
                        <span>{texts.attention[key]}</span>
                        <span className={styles.count}>{item.count}</span>
                      </div>
                    ) : (
                      <Link href={item.href} className={styles.row}>
                        <span>
                          {texts.attention[key]}
                          <span className="bc-sr-only"> · {texts.attention.open}</span>
                        </span>
                        <span className={styles.count}>{item.count}</span>
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {showCost && view.cost !== undefined && <CostCard cost={view.cost} texts={texts.cost} />}
        </Col>
      </Grid>
    </>
  );
}
