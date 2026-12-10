import Link from "next/link";

import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { fill } from "../fill";
import styles from "./analysis.module.css";

/**
 * What the analysis of one conversation says, every text already in the panel's language and as plain text:
 * the model's output is untrusted, so nothing here is Markdown and nothing is a link.
 */
export type TranscriptAnalysisView =
  | {
      state: "done";
      /** The summary in the panel's language (the model returns it in Spanish and English). */
      summary: string;
      /** The closed intent, in words. */
      intent: string;
      /** Free topics, up to five. */
      topics: string[];
      /** In words: "Negativo", "Neutro", "Positivo". */
      sentiment: string;
      /** The resolution in words. */
      resolution: string;
      /** The questions the bot could not answer, up to five; leave it empty when there are none. */
      unanswered: string[];
      /** Why it was flagged, in words; without it the conversation is not flagged. */
      flag?: string;
      /** Preformatted, e.g. "hoy 10:20". */
      analyzedAt: string;
      /** Admin only: the model that analysed it. Never rendered without `showCost`. */
      model?: string;
    }
  /** Waiting for the conversation to be idle. `minutes` is the instance's setting. */
  | { state: "pending"; minutes: string }
  /** The last attempts failed; `reason` is the stored code in words. */
  | { state: "failed"; reason: string }
  /** The admin has not set an analytics model. */
  | { state: "off" };

export type TranscriptAnalysisTexts = {
  title: string;
  labels: { intent: string; topics: string; sentiment: string; resolution: string; flag: string; unanswered: string; analyzedAt: string; model: string };
  /** Beside the list of unanswered questions when it is empty. */
  noUnanswered: string;
  /** `{minutes}` is the idle time that starts the analysis. */
  pending: string;
  /** `{reason}` is the code in words. */
  failed: string;
  failedNote: string;
  /** The client's sentence; the admin also gets the link below. */
  off: string;
  offSettings: string;
};

export type TranscriptAnalysisProps = {
  view: TranscriptAnalysisView;
  /** The link to Ajustes · Analítica; shown to the admin only, so a client page need not (and should not) pass it. */
  settingsHref?: string;
  texts: TranscriptAnalysisTexts;
};

/** A fact made of several phrases: a plain-text list at the full width under its label, not a right-aligned cell. */
function WideFact({ label, items }: { label: string; items: string[] }) {
  return (
    <div className={styles.wide}>
      <dt>{label}</dt>
      <dd>
        <ul className={styles.list}>
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </dd>
    </div>
  );
}

/**
 * The analysis block of a transcript: summary, intent, topics, sentiment, resolution, flag and unanswered
 * questions. `showCost` is the admin's switch: only then the model and the settings link are rendered.
 */
export function AnalysisCard({ view, settingsHref, texts, showCost = false }: TranscriptAnalysisProps & { showCost?: boolean }) {
  let body;
  if (view.state === "done") {
    const l = texts.labels;
    body = (
      <>
        <p className={styles.summary}>{view.summary}</p>
        <dl className={styles.facts}>
          <div>
            <dt>{l.intent}</dt>
            <dd>{view.intent}</dd>
          </div>
          {view.topics.length === 1 && (
            <div>
              <dt>{l.topics}</dt>
              <dd>{view.topics[0]}</dd>
            </div>
          )}
          {view.topics.length > 1 && <WideFact label={l.topics} items={view.topics} />}
          <div>
            <dt>{l.sentiment}</dt>
            <dd>{view.sentiment}</dd>
          </div>
          <div>
            <dt>{l.resolution}</dt>
            <dd>{view.resolution}</dd>
          </div>
          {view.flag !== undefined && (
            <div>
              <dt>{l.flag}</dt>
              <dd>{view.flag}</dd>
            </div>
          )}
          {view.unanswered.length === 0 ? (
            <div>
              <dt>{l.unanswered}</dt>
              <dd>{texts.noUnanswered}</dd>
            </div>
          ) : (
            <WideFact label={l.unanswered} items={view.unanswered} />
          )}
          <div>
            <dt>{l.analyzedAt}</dt>
            <dd>{view.analyzedAt}</dd>
          </div>
          {showCost && view.model !== undefined && (
            <div>
              <dt>{l.model}</dt>
              <dd className={styles.mono}>{view.model}</dd>
            </div>
          )}
        </dl>
      </>
    );
  } else if (view.state === "pending") {
    body = <InlineAlert tone="info">{fill(texts.pending, { minutes: view.minutes })}</InlineAlert>;
  } else if (view.state === "failed") {
    body = (
      <InlineAlert tone="warn">
        {fill(texts.failed, { reason: view.reason })} {texts.failedNote}
      </InlineAlert>
    );
  } else {
    body = (
      <>
        <p className={styles.off}>{texts.off}</p>
        {showCost && settingsHref !== undefined && (
          <Link href={settingsHref} className={styles.link}>
            {texts.offSettings}
          </Link>
        )}
      </>
    );
  }

  return (
    <Card title={texts.title}>
      <div className={styles.body}>{body}</div>
    </Card>
  );
}
