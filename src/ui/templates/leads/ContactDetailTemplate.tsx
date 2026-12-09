import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { CoatTag } from "../../data/Coat";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Col, Grid } from "../../layout/Grid";
import { PageHeader } from "../../layout/PageHeader";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import { deliveryPill, errorCodeText } from "./delivery";
import type { ClientDelivery, DeliveryTexts, ErrorCodeTexts, LeadDelivery, LeadScope } from "./delivery";
import styles from "./leads.module.css";

/** Admin-only delivery details; a client user's view never renders them. */
export type DeliveryDetails = {
  /** Preformatted, e.g. "3 de 6". */
  attempts?: string;
  /** Last error code of `platform/outbound`, e.g. "http_502". */
  lastError?: string;
  /** Preformatted time of the last attempt. */
  lastAttempt?: string;
  /** Preformatted, e.g. "2": the visitor corrected the data once. */
  revision?: string;
};

export type ContactDetailTexts = {
  back?: string;
  /** "Captado {date}". */
  captured: string;
  data: { title: string; meta?: string; conversation: string };
  delivery: {
    title: string;
    /** The client user's title: they may not know what a webhook is. */
    clientTitle: string;
    /** Client user: "Entregado a tu sistema {date}". */
    deliveredAt: string;
    /** Client user, not delivered yet. */
    undelivered: string;
    attempts: string;
    lastError: string;
    lastAttempt: string;
    revision: string;
    /** Admin, no webhook: the contact only lives in the panel. */
    none: string;
    /** Admin: the form and webhook editor. */
    configure: string;
    states: DeliveryTexts;
    errors: ErrorCodeTexts;
    /** The button of `resendAction`; without it there is none. */
    resend?: { label: string; pending: string };
  };
  privacy: {
    title: string;
    /** "Se borrará automáticamente a partir del {date}…", shown only with `deleteOn`. */
    retention: string;
    remove: { trigger: string; title: string; description: string; confirm: string; cancel: string };
  };
  missing: string;
};

export type ContactDetailTemplateProps = {
  /** The h1. */
  email: string;
  /** Preformatted. */
  captured: string;
  appearance: { name: string; coat: string };
  /** The visitor's language, preformatted ("Español"). */
  language: string;
  /** The form's fields in order, email excluded; a missing value renders the grey dash. */
  fields: Array<{ label: string; value?: string }>;
  /** The conversation's transcript. */
  conversationHref?: string;
  scope: LeadScope;
  delivery: { status: LeadDelivery | ClientDelivery; deliveredAt?: string } & DeliveryDetails;
  /** Admin: link to the form and webhook editor (shown when there is no webhook). */
  formHref?: string;
  /**
   * Preformatted date from which the daily purge deletes it (its creation plus the bot's retention), for the
   * admin and the client user alike. Without it, no retention sentence.
   */
  deleteOn?: string;
  deleteAction: FormAction;
  /**
   * Sends a failed delivery again. Offered only when the status is "failed" or the client's "undelivered";
   * the latter also covers a pending one, so the caller passes it only for a delivery that failed.
   */
  resendAction?: FormAction;
  /** What the last resend left, e.g. "Reenvío en cola". */
  resendNotice?: string;
  backHref?: string;
  texts: ContactDetailTexts;
};

/** One contact: its fields, the conversation it came from, its delivery and its deletion. */
export function ContactDetailTemplate({
  email,
  captured,
  appearance,
  language,
  fields,
  conversationHref,
  scope,
  delivery,
  formHref,
  deleteOn,
  deleteAction,
  resendAction,
  resendNotice,
  backHref,
  texts,
}: ContactDetailTemplateProps) {
  const d = texts.delivery;
  const admin = scope === "admin";
  const missing = (
    <span className={styles.missing}>
      <span aria-hidden="true">—</span>
      <span className="bc-sr-only">{texts.missing}</span>
    </span>
  );
  // A client user sees no delivery card when the bot has no webhook: there is nothing to deliver.
  const showDelivery = admin || delivery.status !== "none";
  const resend =
    resendAction !== undefined && d.resend !== undefined && (delivery.status === "failed" || delivery.status === "undelivered") ? (
      <form action={resendAction}>
        <SubmitButton variant="secondary" icon="refresh" pendingLabel={d.resend.pending}>
          {d.resend.label}
        </SubmitButton>
      </form>
    ) : undefined;
  const remove = (
    <ConfirmDialog
      trigger={{ label: texts.privacy.remove.trigger, variant: "danger" }}
      title={texts.privacy.remove.title}
      description={texts.privacy.remove.description}
      confirmLabel={texts.privacy.remove.confirm}
      cancelLabel={texts.privacy.remove.cancel}
      destructive
      action={deleteAction}
    />
  );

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
        title={<span className={styles.title}>{email}</span>}
        subtitle={
          <span className={styles.sub}>
            <CoatTag color={appearance.coat}>{appearance.name}</CoatTag>
            <span>{language}</span>
            <span>{fill(texts.captured, { date: captured })}</span>
          </span>
        }
      />
      <Grid>
        <div className={styles.start}>
          <Card
            title={texts.data.title}
            aside={texts.data.meta}
            footer={
              conversationHref === undefined ? undefined : (
                <Button variant="ink" href={conversationHref} iconEnd="arrow">
                  {texts.data.conversation}
                </Button>
              )
            }
          >
            <dl className={styles.fields}>
              {fields.map((field, i) => (
                <div key={i}>
                  <dt>{field.label}</dt>
                  <dd>{field.value ?? missing}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
        <Col>
          {showDelivery && (
            <Card title={admin ? d.title : d.clientTitle} aside={deliveryPill(delivery.status, scope, d.states)} footer={resend}>
              {resendNotice !== undefined && (
                // InlineAlert's role prop, not a DOM element that could be an <output>.
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                <InlineAlert tone="success" role="status" className={styles.notice}>
                  {resendNotice}
                </InlineAlert>
              )}
              {admin ? (
                delivery.status === "none" ? (
                  <div className={styles.stack}>
                    <p className={styles.note}>{d.none}</p>
                    {formHref !== undefined && (
                      <div>
                        <Button variant="ink" href={formHref} iconEnd="arrow">
                          {d.configure}
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <dl className={styles.meta}>
                    <div>
                      <dt>{d.attempts}</dt>
                      <dd>{delivery.attempts ?? missing}</dd>
                    </div>
                    {delivery.lastError !== undefined && (
                      <div className={styles.wraps}>
                        <dt>{d.lastError}</dt>
                        <dd>
                          <code className={styles.code}>{delivery.lastError}</code>
                        </dd>
                        <dd>{errorCodeText(delivery.lastError, d.errors)}</dd>
                      </div>
                    )}
                    <div>
                      <dt>{d.lastAttempt}</dt>
                      <dd>{delivery.lastAttempt ?? missing}</dd>
                    </div>
                    <div>
                      <dt>{d.revision}</dt>
                      <dd className={styles.num}>{delivery.revision ?? missing}</dd>
                    </div>
                  </dl>
                )
              ) : delivery.status !== "delivered" ? (
                <p className={styles.note}>{d.undelivered}</p>
              ) : (
                // Delivered: the pill says it; the sentence adds when, if known.
                delivery.deliveredAt !== undefined && (
                  <p className={styles.note}>{fill(d.deliveredAt, { date: delivery.deliveredAt })}</p>
                )
              )}
            </Card>
          )}
          {/* Without the retention sentence, the delete button is the card's only content. */}
          <Card title={texts.privacy.title} footer={deleteOn === undefined ? undefined : remove}>
            {deleteOn === undefined ? remove : <p className={styles.note}>{fill(texts.privacy.retention, { date: deleteOn })}</p>}
          </Card>
        </Col>
      </Grid>
    </>
  );
}