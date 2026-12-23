import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { Finding } from "../../feedback/Finding";
import { InlineAlert } from "../../feedback/InlineAlert";
import { PageHeader } from "../../layout/PageHeader";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import { DocumentChanges } from "./DocumentChanges";
import type { DocumentChangeTexts } from "./DocumentChanges";
import { DocumentStatusPill } from "./DocumentStatus";
import type { DocumentStatus, DocumentTexts, DocumentType } from "./DocumentStatus";
import styles from "./knowledge.module.css";
import { ActionForm } from "../ActionForm";

/** What to know of the extracted text: what could not be kept, or was hidden in the file (kno_documents warnings). */
export type DocumentWarning = "tables_lost" | "images_lost" | "content_lost" | "hidden_text" | "truncated";

export type DocumentDetailTexts = {
  document: DocumentTexts;
  /** What is said when the document changes state while on screen. */
  changes?: DocumentChangeTexts;
  back: string;
  /** Subtitle pieces; `{name}` and `{date}` are preformatted. */
  uploaded: string;
  /** The same when the uploader's name is not known; `{date}` is preformatted. */
  uploadedOn: string;
  /** Admin only, e.g. "Embedding: {model}". */
  embedding: string;
  warnings: Record<DocumentWarning, string>;
  /** A PDF or DOCX waiting for its turn to be read. */
  queued: string;
  replacing: string;
  /** A ready document embedded with another model: until it is reindexed it answers by keywords only, not by meaning. */
  outdated: string;
  failed: {
    label: string;
    /** By error code; `unknown` for a code without its own text. */
    codes: Partial<Record<string, string>>;
    unknown: string;
    retry: string;
    retrying: string;
  };
  /** A document, or its new version, that has been processing for hours: its job was lost. */
  stuck: { label: string; text: string };
  preview: {
    title: string;
    /** `{shown}` and `{total}` are preformatted character counts. */
    meta: string;
    label: string;
  };
  /** `{name}` is the document's name. */
  remove: { trigger: string; title: string; description: string; confirm: string; cancel: string };
};

export type DocumentDetail = {
  name: string;
  status: DocumentStatus;
  /** Ready but embedded with another model. */
  outdated?: boolean;
  type: DocumentType;
  /** Preformatted: "2,3 MB · 48 páginas"; omitted when there is none (pasted text has only characters). */
  size?: string;
  /** Preformatted, e.g. "61.204 caracteres". */
  characters: string;
  /** Preformatted, e.g. "52 trozos"; omitted while processing. */
  chunks?: string;
  /** Who added it; left out when the name is not known, and the subtitle says only when. */
  uploadedBy?: string;
  uploaded: string;
  /** Embedding model and dimensions; shown to the admin only. */
  embedding?: string;
  warnings: DocumentWarning[];
  /** The code of a failed ingest. Its sentence is for everyone; the raw code, for the admin only. */
  errorCode?: string;
  /** Processing for hours: the job is lost and a retry queues it again. */
  stale?: boolean;
  /** The first characters of the extracted text. */
  preview: { text: string; shown: string; total: string };
};

export type DocumentDetailTemplateProps = {
  document: DocumentDetail;
  /** The embedding model and the raw error code are admin meta: never shown with "client". */
  scope: "admin" | "client";
  backHref: string;
  /** Rendered when the document failed or is stuck. */
  retryAction?: FormAction;
  deleteAction: FormAction;
  texts: DocumentDetailTexts;
};

/** One document: what was extracted, what was lost, and its text. */
export function DocumentDetailTemplate({
  document: d,
  scope,
  backHref,
  retryAction,
  deleteAction,
  texts: t,
}: DocumentDetailTemplateProps) {
  const failed = d.status === "failed";
  const retry = retryAction !== undefined && (failed || d.stale === true);
  const codeText = d.errorCode === undefined ? t.failed.unknown : (t.failed.codes[d.errorCode] ?? t.failed.unknown);

  return (
    <>
      <div>
        <Button variant="ink" href={backHref} icon="chevron-left">
          {t.back}
        </Button>
      </div>
      <PageHeader
        title={d.name}
        status={<DocumentStatusPill status={d.status} outdated={d.outdated} texts={t.document} />}
        subtitle={
          <span className={styles.sub}>
            <span>{t.document.types[d.type]}</span>
            {d.size !== undefined && <span className={styles.figure}>{d.size}</span>}
            <span className={styles.figure}>{d.characters}</span>
            {d.chunks !== undefined && <span className={styles.figure}>{d.chunks}</span>}
            <span>{d.uploadedBy === undefined ? fill(t.uploadedOn, { date: d.uploaded }) : fill(t.uploaded, { name: d.uploadedBy, date: d.uploaded })}</span>
            {scope === "admin" && d.embedding !== undefined && (
              <span className={styles.mono}>{fill(t.embedding, { model: d.embedding })}</span>
            )}
          </span>
        }
        aside={
          <ConfirmDialog
            trigger={{ label: t.remove.trigger }}
            title={fill(t.remove.title, { name: d.name })}
            description={fill(t.remove.description, { name: d.name })}
            confirmLabel={t.remove.confirm}
            cancelLabel={t.remove.cancel}
            destructive
            action={deleteAction}
          />
        }
      />
      {t.changes && <DocumentChanges key={d.name} documents={[{ id: d.name, name: d.name, status: d.status, retry }]} texts={t.changes} />}
      {failed && (
        <Finding
          tone="danger"
          label={
            <>
              {t.failed.label}
              {scope === "admin" && d.errorCode !== undefined && <code className={styles.code}>{d.errorCode}</code>}
            </>
          }
          action={
            retryAction === undefined ? undefined : (
              <ActionForm action={retryAction} className={styles.findingForm}>
                <SubmitButton pendingLabel={t.failed.retrying} icon="refresh">
                  {t.failed.retry}
                </SubmitButton>
              </ActionForm>
            )
          }
        >
          {codeText}
        </Finding>
      )}
      {d.stale === true && !failed && (
        <Finding
          tone="warn"
          label={t.stuck.label}
          action={
            retryAction === undefined ? undefined : (
              <ActionForm action={retryAction} className={styles.findingForm}>
                <SubmitButton pendingLabel={t.failed.retrying} icon="refresh">
                  {t.failed.retry}
                </SubmitButton>
              </ActionForm>
            )
          }
        >
          {t.stuck.text}
        </Finding>
      )}
      {(d.status === "queued" || d.status === "replacing" || d.outdated === true || d.warnings.length > 0) && (
        <div className={styles.stack}>
          {d.status === "queued" && <InlineAlert tone="info">{t.queued}</InlineAlert>}
          {d.status === "replacing" && <InlineAlert tone="info">{t.replacing}</InlineAlert>}
          {d.outdated === true && <InlineAlert tone="warn">{t.outdated}</InlineAlert>}
          {d.warnings.map((w) => (
            <InlineAlert key={w} tone="warn">
              {t.warnings[w]}
            </InlineAlert>
          ))}
        </div>
      )}
      <Card title={t.preview.title} aside={fill(t.preview.meta, { shown: d.preview.shown, total: d.preview.total })}>
        {/* Focusable so keyboard users can scroll it. */}
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <section className={styles.preview} aria-label={t.preview.label} tabIndex={0}>
          {d.preview.text}
        </section>
      </Card>
    </>
  );
}