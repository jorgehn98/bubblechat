import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { Table, type Column } from "../../data/Table";
import { CoatTag } from "../../data/Coat";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { StatusPill } from "../../feedback/StatusPill";
import { Icon } from "../../icons/Icon";
import { Col, Grid } from "../../layout/Grid";
import { PageHeader } from "../../layout/PageHeader";
import { renderMarkdown } from "../../../markdown/render";
import type { FormAction } from "../form-action";
import { ResolutionPill } from "../conversations/ConversationList";
import type { ConversationResolution, ConversationStatus } from "../conversations/ConversationList";
import { AnalysisCard } from "./AnalysisCard";
import type { TranscriptAnalysisProps } from "./AnalysisCard";
import styles from "./transcript.module.css";

export type TranscriptItem =
  | { kind: "message"; id: string; from: "assistant" | "visitor"; text: string; time?: string; feedback?: "positive" | "negative" }
  | {
      kind: "tool";
      id: string;
      /** What the call did, as one translated line, e.g. "Buscó en el catálogo: “cargador negro”". Plain text. */
      summary: string;
      /** Admin only: the tool's internal name, e.g. "search_catalogue". A client user's item must not carry it. */
      name?: string;
      /** Preformatted, e.g. "1,2 s". */
      duration: string;
      ok: boolean;
      /** Nothing ran, as intended: the privacy notice had to be shown first. A neutral pill, whatever `ok` says. */
      waiting?: boolean;
      /** The turn ended under the call (the visitor left): it may have been done. A warning pill, whatever `ok` says. */
      interrupted?: boolean;
      /** A contact save that ran and kept nothing (a refused field, the limit): a neutral pill, never the "OK" one. */
      notSaved?: boolean;
      /** Admin only: input and result as preformatted text (JSON). A client user's item must not carry it. */
      details?: string;
    };

/** One model request of the conversation, preformatted. Admin only: it carries the provider and the cost. */
export type TranscriptCall = {
  id: string;
  time: string;
  purpose: string;
  model: string;
  /** Null when the provider was never recorded. */
  provider: string | null;
  tokens: string;
  /** In USD credits; a state word ("Pendiente") when the cost is not known. */
  cost: string;
  outcome: { label: string; tone: "ok" | "warn" | "danger" | "neutral" };
};

export type TranscriptCallsTexts = {
  title: string;
  /** Shown beside the title when the list was cut. */
  truncated: string;
  missing: string;
  columns: { time: string; purpose: string; model: string; provider: string; tokens: string; cost: string; outcome: string };
};

export type TranscriptTexts = {
  /** Needed when the conversation has a `status`. */
  status?: Record<ConversationStatus, string>;
  /** The third resolution ("No está claro"); without it an `unclear` conversation has no pill. */
  unclear?: string;
  back?: string;
  thread: { title: string; meta?: string; visitor: string; feedback: { helpful: string; notHelpful: string } };
  /** Labels of the AI notice and privacy lines, shown when the page passes `notices`. */
  system: { aiNotice: string; privacy: string };
  tool: { ok: string; error: string; waiting: string; interrupted: string; notSaved: string; details: string };
  /**
   * What the assistant's Markdown says that is not on screen: the name of a wide table's scrolling box and the
   * new-tab note after a link. They sit inside the messages, so give them in the conversation's language.
   */
  markdown: { table: string; newTab: string };
  meta: {
    title: string;
    bot: string;
    appearance: string;
    messages: string;
    toolCalls: string;
    model: string;
    tokens: string;
    cost: string;
    estimate: string;
  };
  remove: { trigger: string; title: string; description: string; confirm: string; cancel: string };
};

export type TranscriptTemplateProps = {
  /** The first question, or a "Conversación del …" title. */
  title: string;
  /** Without it there is no pill: a conversation has no status until `analytics` has analysed it. */
  status?: ConversationResolution;
  /** The label of a test conversation of the panel, e.g. "Prueba": a neutral pill (it never has a `status`). */
  test?: string;
  appearance: { name: string; coat: string; domain: string };
  /** Preformatted: the conversation's language and start, e.g. "Español", "hoy 09:15". */
  language: string;
  started: string;
  /** The bot's name, used as the assistant's label. */
  bot: string;
  /** What the visitor saw before the first message (DESIGN.md §8). Without it the two system lines are not shown. */
  notices?: { aiNotice: string; privacy: string; /** The language they are written in. */ lang?: string };
  /** The conversation's language tag: the messages are in it, whatever the panel's is. */
  lang?: string;
  /** Set when the title is the visitor's own question. */
  titleLang?: string;
  items: TranscriptItem[];
  counts: { messages: string; toolCalls: string };
  /** Admin only: never pass `showCost` for a client user. */
  showCost?: boolean;
  /**
   * `cost` is in the instance's currency; `credits` is the same spend in USD credits, a second line under
   * it ("0,0321 USD en créditos"). Admin only, like the rest.
   */
  usage?: { model: string; tokens: string; cost: string; credits?: string };
  /** Admin only, with `showCost`: each model request with the provider that answered and its cost. */
  calls?: { rows: TranscriptCall[]; truncated: boolean; texts: TranscriptCallsTexts };
  /** The analysis block above the details; without it the conversation page has none (analytics not wired). */
  analysis?: TranscriptAnalysisProps;
  backHref?: string;
  /** Without it there is no delete button (the page decides who may delete). */
  deleteAction?: FormAction;
  texts: TranscriptTexts;
};

/** The head of a tool row: the summary (and, for the admin, the name) first, then the time and the outcome, which wrap together. */
function toolRow(item: Extract<TranscriptItem, { kind: "tool" }>, texts: TranscriptTexts, expandable: boolean) {
  return (
    <>
      <Icon name="plug" size="sm" />
      <span className={styles.what}>
        <span className={styles.summary}>{item.summary}</span>
        {item.name !== undefined && <span className={styles.mono}>{item.name}</span>}
      </span>
      <span className={styles.outcome}>
        <span className={styles.duration}>{item.duration}</span>
        {item.waiting ? (
          <StatusPill tone="neutral">{texts.tool.waiting}</StatusPill>
        ) : item.interrupted ? (
          <StatusPill tone="warn">{texts.tool.interrupted}</StatusPill>
        ) : item.notSaved ? (
          <StatusPill tone="neutral">{texts.tool.notSaved}</StatusPill>
        ) : (
          <StatusPill tone={item.ok ? "ok" : "danger"}>{item.ok ? texts.tool.ok : texts.tool.error}</StatusPill>
        )}
        {expandable && (
          <span className={styles.more}>
            {texts.tool.details}
            <Icon name="down" size="sm" />
          </span>
        )}
      </span>
    </>
  );
}

const callColumns = (texts: TranscriptCallsTexts): Column<TranscriptCall>[] => [
  { key: "time", header: texts.columns.time, phone: "hidden", render: (call) => call.time },
  { key: "model", header: texts.columns.model, emphasis: true, phone: "title", render: (call) => <span className={styles.mono}>{call.model}</span> },
  { key: "provider", header: texts.columns.provider, render: (call) => call.provider },
  { key: "purpose", header: texts.columns.purpose, render: (call) => call.purpose },
  { key: "tokens", header: texts.columns.tokens, numeric: true, render: (call) => call.tokens },
  { key: "cost", header: texts.columns.cost, numeric: true, phone: "side", render: (call) => call.cost },
  { key: "outcome", header: texts.columns.outcome, render: (call) => <StatusPill tone={call.outcome.tone}>{call.outcome.label}</StatusPill> },
];

/** One conversation: the thread, its tool calls and its metadata. */
export function TranscriptTemplate({
  title,
  status,
  test,
  appearance,
  language,
  started,
  bot,
  notices,
  lang,
  titleLang,
  items,
  counts,
  showCost = false,
  usage,
  calls,
  analysis,
  backHref,
  deleteAction,
  texts,
}: TranscriptTemplateProps) {
  const admin = showCost && usage !== undefined;
  return (
    <>
      {backHref !== undefined && texts.back !== undefined && (
        <div>
          <Button variant="ink" href={backHref} icon="chevron-left">
            {texts.back}
          </Button>
        </div>
      )}
      <PageHeader
        title={titleLang === undefined ? title : <span lang={titleLang}>{title}</span>}
        status={
          status !== undefined ? (
            <ResolutionPill status={status} texts={texts} />
          ) : test !== undefined ? (
            <StatusPill tone="neutral">{test}</StatusPill>
          ) : undefined
        }
        subtitle={
          <span className={styles.sub}>
            <CoatTag color={appearance.coat}>{appearance.name}</CoatTag>
            {appearance.domain !== "" && <span className={styles.mono}>{appearance.domain}</span>}
            <span>{language}</span>
            <span>{started}</span>
          </span>
        }
      />
      <Grid>
        <Col>
          <Card title={texts.thread.title} aside={texts.thread.meta}>
            <ol className={styles.thread}>
              {notices && (
                <>
                  <li className={styles.system}>
                    <span className={styles.aiTag}>
                      <Icon name="bot" size="sm" />
                      {texts.system.aiNotice}
                    </span>
                    <span lang={notices.lang}>{notices.aiNotice}</span>
                  </li>
                  <li className={styles.system}>
                    <Icon name="shield" size="sm" />
                    <span>
                      <b>{texts.system.privacy}</b> <span lang={notices.lang}>{notices.privacy}</span>
                    </span>
                  </li>
                </>
              )}
              {items.map((item) =>
                item.kind === "message" ? (
                  <li key={item.id} className={item.from === "assistant" ? styles.assistant : styles.visitor}>
                    <p className={styles.who}>
                      <b>{item.from === "assistant" ? bot : texts.thread.visitor}</b>
                      {item.time !== undefined && <span>{item.time}</span>}
                      {item.from === "assistant" && item.feedback !== undefined && (
                        <StatusPill tone={item.feedback === "positive" ? "ok" : "danger"}>
                          {item.feedback === "positive" ? texts.thread.feedback.helpful : texts.thread.feedback.notHelpful}
                        </StatusPill>
                      )}
                    </p>
                    {item.from === "assistant" ? (
                      // renderMarkdown escapes the whole text first and builds every tag itself:
                      // it is the transcript's only HTML injection, as in the widget.
                      <div className={`${styles.msg} ${styles.md}`} lang={lang} dangerouslySetInnerHTML={{ __html: renderMarkdown(item.text, texts.markdown) }} />
                    ) : (
                      <p className={styles.msg} lang={lang}>
                        {item.text}
                      </p>
                    )}
                  </li>
                ) : (
                  <li key={item.id} className={styles.tool}>
                    {item.details === undefined ? (
                      <div className={styles.row}>{toolRow(item, texts, false)}</div>
                    ) : (
                      <details>
                        <summary className={`${styles.row} ${styles.expand}`}>
                          {toolRow(item, texts, true)}
                        </summary>
                        <pre className={styles.details}>{item.details}</pre>
                      </details>
                    )}
                  </li>
                ),
              )}
            </ol>
          </Card>
        </Col>
        <Col>
          {analysis && <AnalysisCard {...analysis} showCost={showCost} />}
          <Card
            title={texts.meta.title}
            footer={
              deleteAction === undefined ? undefined : (
                <ConfirmDialog
                  trigger={{ label: texts.remove.trigger, variant: "danger" }}
                  title={texts.remove.title}
                  description={texts.remove.description}
                  confirmLabel={texts.remove.confirm}
                  cancelLabel={texts.remove.cancel}
                  destructive
                  action={deleteAction}
                />
              )
            }
          >
            <dl className={styles.meta}>
              <div>
                <dt>{texts.meta.bot}</dt>
                <dd className={styles.clip} title={bot}>
                  {bot}
                </dd>
              </div>
              <div>
                <dt>{texts.meta.appearance}</dt>
                <dd className={styles.clip} title={appearance.name}>
                  <CoatTag color={appearance.coat}>
                    <span className={styles.clipText}>{appearance.name}</span>
                  </CoatTag>
                </dd>
              </div>
              <div>
                <dt>{texts.meta.messages}</dt>
                <dd className={styles.num}>{counts.messages}</dd>
              </div>
              <div>
                <dt>{texts.meta.toolCalls}</dt>
                <dd className={styles.num}>{counts.toolCalls}</dd>
              </div>
              {admin && (
                <>
                  <div>
                    <dt>{texts.meta.model}</dt>
                    <dd className={styles.mono}>{usage.model}</dd>
                  </div>
                  <div>
                    <dt>{texts.meta.tokens}</dt>
                    <dd className={styles.num}>{usage.tokens}</dd>
                  </div>
                  <div>
                    <dt>{texts.meta.cost}</dt>
                    <dd className={styles.cost}>
                      <StatusPill tone="neutral">{texts.meta.estimate}</StatusPill>
                      <span className={styles.num}>{usage.cost}</span>
                      {usage.credits !== undefined && <span className={styles.credits}>{usage.credits}</span>}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </Card>
        </Col>
      </Grid>
      {showCost && calls !== undefined && calls.rows.length > 0 && (
        <Card title={calls.texts.title} aside={calls.truncated ? calls.texts.truncated : undefined} flush>
          <Table
            caption={calls.texts.title}
            captionHidden
            columns={callColumns(calls.texts)}
            rows={calls.rows}
            rowKey={(call) => call.id}
            missingLabel={calls.texts.missing}
          />
        </Card>
      )}
    </>
  );
}
