import { useId } from "react";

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

export type AlertsTabTexts = {
  title: string;
  intro: string;
  status: { active: string; revoked: string };
  labels: { endpoint: string; key: string; created: string; lastReceived: string; revoked: string };
  /** In "last alert received" while none has arrived. */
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
  copyUrl: string;
  copiedUrl: string;
  copyUrlFailed: string;
  n8n: { title: string; steps: readonly string[]; example: string; privacy: string; guide: string; newTab: string };
};

export type AlertsTabProps = {
  texts: AlertsTabTexts;
  /** Full URL of the instance's `/api/alerts`. */
  endpoint: string;
  /** The key as the core reads it, preformatted; never the key itself. null: the client never had one. */
  alertKey: { status: "active" | "revoked"; prefix: string; created: string; lastReceived: string | null; revoked: string | null } | null;
  clientActive: boolean;
  /** A request body, shown as it is given. */
  example: string;
  /** The full guide, opened in a new tab. */
  guideHref: string;
  /** Right after creating or regenerating the key: the only render that ever carries it. */
  newKey?: string;
  actions: { create: FormAction; regenerate: FormAction; revoke: FormAction };
};

/**
 * The Alerts tab of a client's page: the key its automations report failures with (`POST /api/alerts`) and how to
 * connect n8n. Admin only, like the page: alerts and their key never reach a client user.
 */
export function AlertsTab({ texts, endpoint, alertKey, clientActive, example, guideHref, newKey, actions }: AlertsTabProps) {
  const exampleId = useId();
  const active = alertKey?.status === "active";
  const l = texts.labels;
  const n = texts.n8n;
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
            aside={alertKey === null ? undefined : <StatusPill tone={active ? "ok" : "neutral"}>{texts.status[alertKey.status]}</StatusPill>}
          >
            <div className={styles.body}>
              <p className={styles.note}>{texts.intro}</p>
              {!clientActive && <InlineAlert tone="warn">{texts.archived}</InlineAlert>}
              <dl className={styles.facts}>
                <div className={styles.wide}>
                  <dt>{l.endpoint}</dt>
                  <dd className={styles.copyable}>
                    <code className={styles.secret}>{endpoint}</code>
                    <CopyButton value={endpoint} label={texts.copyUrl} copiedLabel={texts.copiedUrl} failedLabel={texts.copyUrlFailed} />
                  </dd>
                </div>
                {alertKey !== null && (
                  <>
                    <div>
                      <dt>{l.key}</dt>
                      <dd className={styles.mono}>{alertKey.prefix}…</dd>
                    </div>
                    <div>
                      <dt>{l.created}</dt>
                      <dd>{alertKey.created}</dd>
                    </div>
                    {alertKey.revoked === null ? (
                      <div>
                        <dt>{l.lastReceived}</dt>
                        <dd className={alertKey.lastReceived === null ? styles.secondary : undefined}>{alertKey.lastReceived ?? texts.never}</dd>
                      </div>
                    ) : (
                      <div>
                        <dt>{l.revoked}</dt>
                        <dd>{alertKey.revoked}</dd>
                      </div>
                    )}
                  </>
                )}
              </dl>
              {!active && <p className={styles.note}>{alertKey === null ? texts.none : texts.revokedNote}</p>}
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
              <div className={styles.block}>
                <h3 id={exampleId} className={styles.label}>
                  {n.example}
                </h3>
                {/* A named region, focusable so keyboard users can scroll it when it overflows. */}
                {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
                <section aria-labelledby={exampleId} tabIndex={0} className={styles.code}>
                  <pre className={styles.pre}>
                    <code>{example}</code>
                  </pre>
                </section>
              </div>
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