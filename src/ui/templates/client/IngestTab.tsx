import { CopyButton } from "../../controls/CopyButton";
import { Card } from "../../data/Card";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { StatusSlot } from "../../feedback/StatusSlot";
import { Col, Grid } from "../../layout/Grid";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import styles from "./alerts.module.css";

export type IngestTabTexts = {
  title: string;
  intro: string;
  status: { active: string; revoked: string };
  labels: { documentsEndpoint: string; catalogueEndpoint: string; key: string; created: string; lastUsed: string; revoked: string };
  /** In "last used" while the key has never been used. */
  never: string;
  /** The client never had a key. */
  none: string;
  revokedNote: string;
  /** The client is archived: its key is refused meanwhile. */
  archived: string;
  create: string;
  creating: string;
  regenerate: { trigger: string; title: string; description: string; confirm: string };
  revoke: { trigger: string; title: string; description: string; confirm: string };
  cancel: string;
  oneTime: { intro: string; once: string; copy: string; copied: string; copyFailed: string };
  copyDocumentsUrl: string;
  copiedDocumentsUrl: string;
  copyDocumentsUrlFailed: string;
  copyCatalogueUrl: string;
  copiedCatalogueUrl: string;
  copyCatalogueUrlFailed: string;
  connect: { title: string; steps: readonly string[]; privacy: string; guide: string; newTab: string };
};

export type IngestTabProps = {
  texts: IngestTabTexts;
  /** Full URL of the instance's `/api/ingest/documents`. */
  documentsEndpoint: string;
  /** Full URL of the instance's `/api/ingest/catalogue`. */
  catalogueEndpoint: string;
  /** The key as the core reads it, preformatted; never the key itself. null: the client never had one. */
  ingestKey: { status: "active" | "revoked"; prefix: string; created: string; lastUsed: string | null; revoked: string | null } | null;
  clientActive: boolean;
  /** The full guide, opened in a new tab. */
  guideHref: string;
  /** Right after creating or regenerating the key: the only render that ever carries it. */
  newKey?: string;
  actions: { create: FormAction; regenerate: FormAction; revoke: FormAction };
};

/**
 * The API tab of a client's page: the key its automations upload documents and catalogue CSVs with, the two
 * endpoints and how to connect n8n. Admin only, like the page: the key never reaches a client user.
 */
export function IngestTab({
  texts,
  documentsEndpoint,
  catalogueEndpoint,
  ingestKey,
  clientActive,
  guideHref,
  newKey,
  actions,
}: IngestTabProps) {
  const active = ingestKey?.status === "active";
  const l = texts.labels;
  const n = texts.connect;
  return (
    <>
      {/* Shown this once: the focus goes to it, and a reload loses it for good. */}
      <StatusSlot
        focusKey={newKey}
        action={newKey && <CopyButton value={newKey} label={texts.oneTime.copy} copiedLabel={texts.oneTime.copied} failedLabel={texts.oneTime.copyFailed} />}
      >
        {newKey && (
          <>
            {texts.oneTime.intro} <code className={styles.secret}>{newKey}</code> {texts.oneTime.once}
          </>
        )}
      </StatusSlot>
      <Grid>
        <Col>
          <Card
            title={texts.title}
            aside={ingestKey === null ? undefined : <StatusPill tone={active ? "ok" : "neutral"}>{texts.status[ingestKey.status]}</StatusPill>}
          >
            <div className={styles.body}>
              <p className={styles.note}>{texts.intro}</p>
              {!clientActive && <InlineAlert tone="warn">{texts.archived}</InlineAlert>}
              <dl className={styles.facts}>
                <div className={styles.wide}>
                  <dt>{l.documentsEndpoint}</dt>
                  <dd className={styles.copyable}>
                    <code className={styles.secret}>{documentsEndpoint}</code>
                    <CopyButton
                      value={documentsEndpoint}
                      label={texts.copyDocumentsUrl}
                      copiedLabel={texts.copiedDocumentsUrl}
                      failedLabel={texts.copyDocumentsUrlFailed}
                    />
                  </dd>
                </div>
                <div className={styles.wide}>
                  <dt>{l.catalogueEndpoint}</dt>
                  <dd className={styles.copyable}>
                    <code className={styles.secret}>{catalogueEndpoint}</code>
                    <CopyButton
                      value={catalogueEndpoint}
                      label={texts.copyCatalogueUrl}
                      copiedLabel={texts.copiedCatalogueUrl}
                      failedLabel={texts.copyCatalogueUrlFailed}
                    />
                  </dd>
                </div>
                {ingestKey !== null && (
                  <>
                    <div>
                      <dt>{l.key}</dt>
                      <dd className={styles.mono}>{ingestKey.prefix}…</dd>
                    </div>
                    <div>
                      <dt>{l.created}</dt>
                      <dd>{ingestKey.created}</dd>
                    </div>
                    {ingestKey.revoked === null ? (
                      <div>
                        <dt>{l.lastUsed}</dt>
                        <dd className={ingestKey.lastUsed === null ? styles.secondary : undefined}>{ingestKey.lastUsed ?? texts.never}</dd>
                      </div>
                    ) : (
                      <div>
                        <dt>{l.revoked}</dt>
                        <dd>{ingestKey.revoked}</dd>
                      </div>
                    )}
                  </>
                )}
              </dl>
              {!active && <p className={styles.note}>{ingestKey === null ? texts.none : texts.revokedNote}</p>}
              <div className={styles.actions}>
                {active ? (
                  <>
                    <ConfirmDialog
                      trigger={{ label: texts.regenerate.trigger, icon: "refresh" }}
                      title={texts.regenerate.title}
                      description={texts.regenerate.description}
                      confirmLabel={texts.regenerate.confirm}
                      cancelLabel={texts.cancel}
                      action={actions.regenerate}
                    />
                    <ConfirmDialog
                      trigger={{ label: texts.revoke.trigger, variant: "danger" }}
                      title={texts.revoke.title}
                      description={texts.revoke.description}
                      confirmLabel={texts.revoke.confirm}
                      cancelLabel={texts.cancel}
                      destructive
                      action={actions.revoke}
                    />
                  </>
                ) : (
                  <form action={actions.create}>
                    <SubmitButton icon="plus" pendingLabel={texts.creating}>
                      {texts.create}
                    </SubmitButton>
                  </form>
                )}
              </div>
            </div>
          </Card>
        </Col>
        <Col>
          <Card title={n.title}>
            <div className={styles.body}>
              <ol className={styles.steps}>
                {n.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <p className={styles.note}>{n.privacy}</p>
              <p>
                <a href={guideHref} target="_blank" rel="noopener noreferrer" className={styles.guide}>
                  {n.guide}
                  <span className="bc-sr-only"> {n.newTab}</span>
                </a>
              </p>
            </div>
          </Card>
        </Col>
      </Grid>
    </>
  );
}
