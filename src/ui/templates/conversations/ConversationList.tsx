import Link from "next/link";

import { cx } from "../../cx";
import { CoatTag } from "../../data/Coat";
import { StatusPill } from "../../feedback/StatusPill";
import styles from "./conversation-list.module.css";

export type ConversationStatus = "resolved" | "unresolved";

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
  /** Without it there is no pill: conversations have no status until `analytics` classifies them. */
  status?: ConversationStatus;
  topic?: string;
  /** Preformatted with its unit by the platform i18n, e.g. "8 mensajes". */
  messages: string;
  /** Preformatted estimate; only rendered when the list has `showCost` (admin). */
  cost?: string;
};

export type ConversationListTexts = {
  /** Needed by rows that have a `status`. */
  status?: Record<ConversationStatus, string>;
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
          </div>
          <div className={styles.side}>
            {row.status !== undefined && texts.status && (
              <StatusPill tone={row.status === "resolved" ? "ok" : "warn"}>{texts.status[row.status]}</StatusPill>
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
