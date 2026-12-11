import Link from "next/link";

import { cx } from "../../cx";
import { CoatTag } from "../../data/Coat";
import { StatusPill } from "../../feedback/StatusPill";
import { Icon } from "../../icons/Icon";
import styles from "./conversation-list.module.css";

export type ConversationStatus = "resolved" | "unresolved";

/** What the analysis concluded. `unclear` is the model's "can't tell": neither good nor bad news. */
export type ConversationResolution = ConversationStatus | "unclear";

const RESOLUTION_TONE = { resolved: "ok", unresolved: "warn", unclear: "neutral" } as const;

/** The pill of a resolution; null when the text for it is missing (an older page that words only two). */
export function ResolutionPill({
  status,
  texts,
}: {
  status: ConversationResolution;
  texts: Pick<ConversationListTexts, "status" | "unclear">;
}) {
  const label = status === "unclear" ? texts.unclear : texts.status?.[status];
  return label === undefined ? null : <StatusPill tone={RESOLUTION_TONE[status]}>{label}</StatusPill>;
}

export type ConversationRow = {
  id: string;
  /** The transcript. */
  href?: string;
  /** Preformatted, e.g. "hoy 10:42"; `dateTime` is the machine-readable value. */
  time: string;
  dateTime?: string;
  appearance: { name: string; coat: string };
  /** The bot that answered, shown before the answer excerpt. */
  bot: string;
  question: string;
  answer?: string;
  /** Without it there is no pill: a conversation has no status until `analytics` has analysed it. */
  status?: ConversationResolution;
  /**
   * The label of a test conversation of the panel, e.g. "Prueba": a neutral pill. It is never analysed, so it never
   * has a `status` too.
   */
  test?: string;
  /** The analysed intent in words, e.g. "Precio"; a line under the answer. Plain text. */
  intent?: string;
  /**
   * Why the analysis flagged it, in words, e.g. "Pidió hablar con una persona". Shown as text with the
   * `flagged` label, never as a second pill: a row has one pill (DESIGN.md §7).
   */
  flag?: string;
  topic?: string;
  /** Preformatted with its unit by the platform i18n, e.g. "8 mensajes". */
  messages: string;
  /** Preformatted estimate; only rendered when the list has `showCost` (admin). */
  cost?: string;
};

export type ConversationListTexts = {
  /** Needed by rows that have a `status`. */
  status?: Record<ConversationStatus, string>;
  /** The third resolution, e.g. "No está claro"; without it an `unclear` row has no pill. */
  unclear?: string;
  /** Before a flagged row's reason, e.g. "Marcada". Needed by rows that have a `flag`. */
  flagged?: string;
  /** Under the cost, e.g. "Estimación". */
  costLabel: string;
  /** Read for a missing cost, e.g. "Sin dato". */
  missing: string;
};

type ConversationListProps = {
  rows: ConversationRow[];
  texts: ConversationListTexts;
  /** Admin only: never pass it for a client user. */
  showCost?: boolean;
};

/**
 * Conversation rows (port of `.conv` in system.html): time and appearance,
 * first question and answer excerpt, status and topic. Two lines on phones.
 */
export function ConversationList({ rows, texts, showCost = false }: ConversationListProps) {
  return (
    <ul className={cx(styles.list, showCost && styles.withCost)}>
      {rows.map((row) => (
        <li key={row.id} className={styles.conv}>
          <div className={styles.when}>
            <time dateTime={row.dateTime}>{row.time}</time>
            <CoatTag color={row.appearance.coat}>{row.appearance.name}</CoatTag>
          </div>
          <div className={styles.body}>
            <p className={styles.q}>
              {row.href ? (
                <Link href={row.href} className={styles.link}>
                  {row.question}
                </Link>
              ) : (
                row.question
              )}
            </p>
            {row.answer !== undefined && (
              <p className={styles.a}>
                <b>{row.bot}</b>
                <span>{row.answer}</span>
              </p>
            )}
            {(row.intent !== undefined || row.flag !== undefined) && (
              <p className={styles.analysis}>
                {row.intent !== undefined && <span>{row.intent}</span>}
                {row.flag !== undefined && (
                  <span className={styles.flag}>
                    <Icon name="alert" size="sm" />
                    {texts.flagged && <b>{texts.flagged}</b>} {row.flag}
                  </span>
                )}
              </p>
            )}
          </div>
          <div className={styles.side}>
            {row.status !== undefined ? (
              <ResolutionPill status={row.status} texts={texts} />
            ) : (
              row.test !== undefined && <StatusPill tone="neutral">{row.test}</StatusPill>
            )}
            <span className={styles.topic}>{[row.topic, row.messages].filter(Boolean).join(" · ")}</span>
          </div>
          {showCost && (
            <div className={styles.cost}>
              {row.cost ?? (
                <>
                  <span aria-hidden="true">—</span>
                  <span className="bc-sr-only">{texts.missing}</span>
                </>
              )}
              <span className={styles.costLabel}>{texts.costLabel}</span>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
