import { cx } from "../../cx";
import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { StatusSlot } from "../../feedback/StatusSlot";
import { PageHeader } from "../../layout/PageHeader";
import type { FormAction } from "../form-action";
import styles from "./versions.module.css";

export type DiffLine = { kind: "same" | "removed" | "added"; text: string };

export type VersionsDetailTexts = {
  actor: string;
  origin: string;
  matchesCurrent: string;
  matchesCurrentNote: string;
  compareTitle: string;
  noChanges: string;
  current: string;
  version: string;
  changedFields: string;
  promptTitle: string;
  promptChanged: string;
  promptSame: string;
  diffRemoved: string;
  diffAdded: string;
  diffFallback: string;
  fullPrompt: string;
  fullPromptLabel: string;
  diffLabel: string;
  configTitle: string;
  restore: string;
  restoreTitle: string;
  restoreDescription: string;
  restoreConfirm: string;
  restoreCancel: string;
};

export type VersionsDetailField = { key: string; label: string; value: string; changed: boolean };
export type VersionsCompareRow = { key: string; label: string; current: string; version: string };

export type AgentVersionDetailProps = {
  title: string;
  subtitle: string;
  backHref: string;
  backLabel: string;
  time: string;
  dateTime: string;
  actor: string;
  origin: string;
  matchesCurrent: boolean;
  changedFields: string[];
  changedRows: VersionsCompareRow[];
  fields: VersionsDetailField[];
  promptChanged: boolean;
  promptFull: string;
  promptDiff: DiffLine[];
  diffFallback: boolean;
  restoreAction?: FormAction;
  notice?: { tone: "success" | "danger"; text: string };
  texts: VersionsDetailTexts;
};

function prefixOf(kind: DiffLine["kind"]): string {
  if (kind === "removed") return "-";
  if (kind === "added") return "+";
  return " ";
}

/** Admin only: one version, its values, the comparison with the current configuration and the confirmed restore. */
export function AgentVersionDetailTemplate({
  title,
  subtitle,
  backHref,
  backLabel,
  time,
  dateTime,
  actor,
  origin,
  matchesCurrent,
  changedFields,
  changedRows,
  fields,
  promptChanged,
  promptFull,
  promptDiff,
  diffFallback,
  restoreAction,
  notice,
  texts,
}: AgentVersionDetailProps) {
  const nothingChanged = !promptChanged && changedRows.length === 0;
  return (
    <>
      <div>
        <Button variant="ink" href={backHref} icon="chevron-left">
          {backLabel}
        </Button>
      </div>
      <PageHeader title={title} status={matchesCurrent ? <StatusPill tone="ok">{texts.matchesCurrent}</StatusPill> : undefined} subtitle={subtitle} />
      <div className={styles.stack}>
        <StatusSlot tone={notice?.tone}>{notice?.text}</StatusSlot>
        <Card title={texts.compareTitle}>
          <div className={styles.detailMeta}>
            <p className={styles.metaLine}>
              <time dateTime={dateTime}>{time}</time>
              <span>
                {texts.actor}: <strong>{actor}</strong>
              </span>
              <span>
                {texts.origin}: <strong>{origin}</strong>
              </span>
            </p>
            {changedFields.length > 0 && (
              <p className={styles.changed}>
                <span className={styles.metaLabel}>{texts.changedFields}:</span> {changedFields.join(", ")}
              </p>
            )}
          </div>
          {matchesCurrent && <InlineAlert tone="info">{texts.matchesCurrentNote}</InlineAlert>}
          {nothingChanged && <InlineAlert tone="info">{texts.noChanges}</InlineAlert>}
          {promptChanged && (
            <section className={styles.promptSection} aria-labelledby="version-prompt-diff">
              <h3 id="version-prompt-diff" className={styles.sectionTitle}>
                {texts.promptTitle}
              </h3>
              <p className={styles.sectionNote}>{texts.promptChanged}</p>
              {diffFallback && <InlineAlert tone="warn">{texts.diffFallback}</InlineAlert>}
              {/* A named region, focusable so keyboard users can scroll it when it overflows. */}
              {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
              <section className={styles.diff} tabIndex={0} aria-label={texts.diffLabel}>
                {promptDiff.map((line, index) => (
                  <div key={index} className={cx(styles.diffLine, styles[line.kind])}>
                    <span className={styles.diffPrefix} aria-hidden="true">
                      {prefixOf(line.kind)}
                    </span>
                    {line.kind !== "same" && (
                      <span className="bc-sr-only">{line.kind === "removed" ? texts.diffRemoved : texts.diffAdded}</span>
                    )}
                    <code className={styles.diffText}>{line.text === "" ? " " : line.text}</code>
                  </div>
                ))}
              </section>
            </section>
          )}
          {changedRows.length > 0 && (
            <ul className={styles.compareList}>
              {changedRows.map((row) => (
                <li key={row.key}>
                  <h3 className={styles.sectionTitle}>{row.label}</h3>
                  <dl className={styles.compareValues}>
                    <div>
                      <dt>{texts.current}</dt>
                      <dd>{row.current}</dd>
                    </div>
                    <div>
                      <dt>{texts.version}</dt>
                      <dd>{row.version}</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
          )}
          {!matchesCurrent && restoreAction !== undefined && (
            <div className={styles.restore}>
              <ConfirmDialog
                trigger={{ label: texts.restore, variant: "secondary" }}
                title={texts.restoreTitle}
                description={texts.restoreDescription}
                confirmLabel={texts.restoreConfirm}
                cancelLabel={texts.restoreCancel}
                action={restoreAction}
              />
            </div>
          )}
        </Card>
        <Card title={texts.promptTitle}>
          {!promptChanged && <p className={styles.sectionNote}>{texts.promptSame}</p>}
          <details className={styles.fullPrompt}>
            <summary className={styles.summary}>{texts.fullPrompt}</summary>
            {/* A named region, focusable so keyboard users can scroll it when it overflows. */}
            {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
            <pre className={styles.promptFull} tabIndex={0} aria-label={texts.fullPromptLabel}>
              {promptFull}
            </pre>
          </details>
        </Card>
        <Card title={texts.configTitle}>
          <dl className={styles.fieldsList}>
            {fields.map((field) => (
              <div key={field.key}>
                <dt>{field.label}</dt>
                <dd>{field.value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </>
  );
}
