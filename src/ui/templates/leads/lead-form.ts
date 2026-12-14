// LeadFormTemplate's types, apart so its server and client parts share them without an import cycle.
import type { FormAction } from "../form-action";
import type { TimeSavedHintTexts } from "../TimeSavedHint";
import type { ErrorCodeTexts } from "./delivery";

/** What the webhook sends: the envelope around the lead, or the form's fields at the root. */
export type LeadWebhookFormat = "envelope" | "flat";

export type LeadFieldType = "text" | "email" | "phone" | "textarea";

/** A form field as stored; `email` is always there, first and required. */
export type LeadField = {
  key: string;
  /** By locale code, e.g. { es: "Nombre", en: "Name" }. */
  labels: Record<string, string>;
  type: LeadFieldType;
  required: boolean;
};

/**
 * A webhook header as the caller holds it, e.g. a `led_forms` row
 * (`{ name, value | valueEnc, secret }`). Only `safeWebhookHeaders` reads it.
 */
export type WebhookHeaderInput = {
  name: string;
  secret: boolean;
  value?: string;
  /**
   * A secret whose value was typed in a save that was refused, so it is not stored: the editor
   * asks for its value again (the value itself never comes back) and keeps it a secret.
   */
  pending?: boolean;
};

/**
 * A webhook header as the editor gets it. A secret has no value field on
 * purpose: only this shape crosses to the browser.
 */
export type WebhookHeader = { name: string; secret: false; value: string } | { name: string; secret: true; pending?: true };

/** Result of the last "Probar envío": a status, a duration and a sentence on the time saved, or an outbound error code. Never the response body. */
export type WebhookTestResult = { ok: true; status: string; duration: string; timeSaved: string } | { ok: false; code: string; duration?: string };

export type LeadFormTexts = {
  back?: string;
  form: {
    title: string;
    meta?: string;
    enabled: string;
    enabledHelp: string;
    fields: string;
    fieldsHelp: string;
    field: string;
    key: string;
    /** "Etiqueta ({lang})". */
    label: string;
    type: string;
    types: Record<LeadFieldType, string>;
    required: string;
    /** The fixed email row: "Siempre se pide y es obligatorio". */
    emailFixed: string;
    add: string;
    /** "Máximo {max} campos, email incluido". */
    max: string;
    /** "Quitar el campo {name}". */
    remove: string;
    retention: string;
    retentionHelp: string;
    /** The link to the bot's Ajustes tab, where the period is changed. */
    retentionLink: string;
  };
  webhook: {
    title: string;
    meta?: string;
    url: string;
    urlHelp: string;
    enabled: string;
    enabledHelp: string;
    format: string;
    /** What each format sends, and that on a name clash the system field gets the `bc_` prefix. */
    formatHelp: string;
    formats: Record<LeadWebhookFormat, string>;
    headers: string;
    headersHelp: string;
    headersEmpty: string;
    header: string;
    name: string;
    value: string;
    secret: string;
    /** A saved secret: "Guardado · no se muestra". */
    saved: string;
    replace: string;
    keep: string;
    add: string;
    /** "Quitar la cabecera {name}". */
    remove: string;
  };
  test: {
    title: string;
    help: string;
    run: string;
    running: string;
    /** Why it is disabled: no URL saved yet. */
    disabled: string;
    /** "Respuesta {status} en {duration}." */
    ok: string;
    /** "Falló tras {duration}." (when there is a duration). */
    failedAfter: string;
    timeSavedHint: TimeSavedHintTexts;
    errors: ErrorCodeTexts;
  };
  save: string;
  saving: string;
};

export type LeadFormTemplateProps = {
  /** The page's h1, e.g. "Formulario de contacto". */
  title: string;
  /** One line with data, e.g. the bot. */
  subtitle?: string;
  backHref?: string;
  /**
   * The stored form. After a failed save, pass back what was submitted
   * instead: React resets the form after its action, so the fields return to
   * these values. A secret's value never reaches the editor: `safeWebhookHeaders` drops it.
   */
  initial: {
    enabled: boolean;
    fields: LeadField[];
    webhook: { url: string; enabled: boolean; format: LeadWebhookFormat; headers: WebhookHeaderInput[] };
  };
  /**
   * How long the contacts are kept, shown and not edited here: the period is changed in one place, the
   * bot's Ajustes tab (`href`). `text` is preformatted ("24 meses").
   */
  retention: { text: string; href: string };
  /** Field labels are asked for in each of these. */
  locales: Array<{ code: string; label: string }>;
  /** The `led_forms` limit, email included. */
  maxFields: number;
  /**
   * Saves everything. Fields: enabled, fields.<i>.{key,type,required,labels.<code>},
   * webhook.{url,enabled,format}, webhook.headers.<i>.{name,value,secret,keep}.
   * A saved secret left as it is posts `keep=1` and no value: keep the stored
   * one. Its name cannot change (it is part of the encryption's AAD): to
   * rename it, remove it and add it again.
   */
  /** Changes with every save result: the form mounts again from `initial`. */
  formKey?: number;
  action: FormAction;
  /** Tests the saved webhook (`leads.testWebhook`). */
  testAction: FormAction;
  /** No URL saved yet: the test is disabled with a reason. */
  canTest: boolean;
  test?: WebhookTestResult;
  /**
   * Server-side errors by field name (the names above). The `<i>` is the
   * row's index in the submitted form, which is the order the editor shows.
   */
  errors?: Partial<Record<string, string>>;
  /** A failure that is not about one field. */
  formError?: string;
  /** Result of the last save. */
  notice?: { tone: "success" | "danger"; text: string };
  texts: LeadFormTexts;
};
