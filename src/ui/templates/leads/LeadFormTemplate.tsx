"use client";

import { useRef, useState } from "react";
import { flushSync, useFormStatus } from "react-dom";

import { Button } from "../../controls/Button";
import { Checkbox } from "../../controls/Checkbox";
import { Field } from "../../controls/Field";
import { IconButton } from "../../controls/IconButton";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { Switch } from "../../controls/Switch";
import { cx } from "../../cx";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Icon } from "../../icons/Icon";
import { PageHeader } from "../../layout/PageHeader";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import { errorCodeText } from "./delivery";
import type { ErrorCodeTexts } from "./delivery";
import styles from "./leads.module.css";

/** `led_forms` limit (stage-02 §8), email included. */
export const MAX_LEAD_FIELDS = 12;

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
 * A webhook header as read back. A secret has no value field on purpose: the
 * core never returns it, and the template could not render it by mistake.
 */
export type WebhookHeader = { name: string; secret: false; value: string } | { name: string; secret: true };

/** Result of the last "Probar envío": a status and duration, or an outbound error code. Never the response body. */
export type WebhookTestResult = { ok: true; status: string; duration: string } | { ok: false; code: string; duration?: string };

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
  };
  webhook: {
    title: string;
    meta?: string;
    url: string;
    urlHelp: string;
    enabled: string;
    enabledHelp: string;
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
  initial: {
    enabled: boolean;
    fields: LeadField[];
    retentionMonths: number;
    webhook: { url: string; enabled: boolean; headers: WebhookHeader[] };
  };
  /** Field labels are asked for in each of these. */
  locales: Array<{ code: string; label: string }>;
  /**
   * Saves everything. Fields: enabled, fields.<i>.{key,type,required,labels.<code>},
   * retentionMonths, webhook.{url,enabled}, webhook.headers.<i>.{name,value,secret,keep}.
   * A saved secret left as it is posts `keep=1` and no value: keep the stored
   * one. Its name cannot change (it is part of the encryption's AAD): to
   * rename it, remove it and add it again.
   */
  action: FormAction;
  /** Tests the saved webhook (`leads.testWebhook`). */
  testAction: FormAction;
  /** No URL saved yet: the test is disabled with a reason. */
  canTest: boolean;
  test?: WebhookTestResult;
  /** Server-side errors by field name (the names above). */
  errors?: Partial<Record<string, string>>;
  /** A failure that is not about one field. */
  formError?: string;
  /** Result of the last save. */
  notice?: { tone: "success" | "danger"; text: string };
  texts: LeadFormTexts;
};

type FieldRow = LeadField & { id: number };
type HeaderRow = { id: number; name: string; value: string; secret: boolean; saved: boolean; wasSaved: boolean };

/** Admin only: the contact form the agent asks for, and the webhook each contact is sent to. */
export function LeadFormTemplate({
  title,
  subtitle,
  backHref,
  initial,
  locales,
  action,
  testAction,
  canTest,
  test,
  errors,
  formError,
  notice,
  texts,
}: LeadFormTemplateProps) {
  const t = texts.test;
  return (
    <>
      {backHref !== undefined && texts.back !== undefined && (
        <div>
          <Button variant="ink" href={backHref} icon="chevron-left">
            {texts.back}
          </Button>
        </div>
      )}
      <PageHeader title={title} subtitle={subtitle} />
      <div className={styles.layout}>
        <form action={action} className={styles.form}>
          {notice && (
            // InlineAlert's role prop, not a DOM element that could be an <output>.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            <InlineAlert tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
              {notice.text}
            </InlineAlert>
          )}
          {formError !== undefined && (
            <InlineAlert tone="danger" role="alert">
              {formError}
            </InlineAlert>
          )}
          <Card title={texts.form.title} aside={texts.form.meta}>
            <div className={styles.stack}>
              <Switch
                name="enabled"
                label={texts.form.enabled}
                description={texts.form.enabledHelp}
                defaultChecked={initial.enabled}
              />
              <Fields initial={initial.fields} locales={locales} errors={errors} texts={texts.form} />
              <Field label={texts.form.retention} help={texts.form.retentionHelp} error={errors?.retentionMonths}>
                {(p) => (
                  <Input
                    {...p}
                    type="number"
                    name="retentionMonths"
                    min={1}
                    step={1}
                    inputMode="numeric"
                    defaultValue={initial.retentionMonths}
                    className={styles.months}
                  />
                )}
              </Field>
            </div>
          </Card>
          <Card title={texts.webhook.title} aside={texts.webhook.meta}>
            <div className={styles.stack}>
              <Field label={texts.webhook.url} help={texts.webhook.urlHelp} error={errors?.["webhook.url"]}>
                {(p) => (
                  <Input
                    {...p}
                    type="url"
                    name="webhook.url"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    defaultValue={initial.webhook.url}
                    className={styles.mono}
                  />
                )}
              </Field>
              <Switch
                name="webhook.enabled"
                label={texts.webhook.enabled}
                description={texts.webhook.enabledHelp}
                defaultChecked={initial.webhook.enabled}
              />
              <Headers initial={initial.webhook.headers} errors={errors} texts={texts.webhook} />
            </div>
          </Card>
          <div className={styles.footer}>
            <SubmitButton pendingLabel={texts.saving}>{texts.save}</SubmitButton>
          </div>
        </form>
        <div className={styles.side}>
          <Card title={t.title}>
            <form action={testAction} className={styles.stack}>
              <p className={styles.note}>{t.help}</p>
              {test !== undefined &&
                (test.ok ? (
                  // InlineAlert's role prop, not a DOM element that could be an <output>.
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                  <InlineAlert tone="success" role="status">
                    {fill(t.ok, { status: test.status, duration: test.duration })}
                  </InlineAlert>
                ) : (
                  <InlineAlert tone="danger" role="alert">
                    <code className={styles.code}>{test.code}</code> {errorCodeText(test.code, t.errors)}
                    {test.duration !== undefined && ` ${fill(t.failedAfter, { duration: test.duration })}`}
                  </InlineAlert>
                ))}
              <div className={styles.action}>
                <TestButton disabled={!canTest} reason={t.disabled} pendingLabel={t.running}>
                  {t.run}
                </TestButton>
              </div>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}

/** Secondary submit with its own pending state (SubmitButton is the primary). */
function TestButton({
  disabled,
  reason,
  pendingLabel,
  children,
}: {
  disabled: boolean;
  reason: string;
  pendingLabel: string;
  children: string;
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      icon="send"
      disabled={disabled}
      disabledReason={disabled ? reason : undefined}
      loading={pending}
      loadingLabel={pendingLabel}
    >
      {children}
    </Button>
  );
}

function Fields({
  initial,
  locales,
  errors,
  texts: t,
}: {
  initial: LeadField[];
  locales: Array<{ code: string; label: string }>;
  errors?: Partial<Record<string, string>>;
  texts: LeadFormTexts["form"];
}) {
  // Email first and only once, whatever the stored order. Ids are row identities for React keys and focus.
  const [rows, setRows] = useState<FieldRow[]>(() => {
    const email: LeadField = { key: "email", labels: initial.find((f) => f.key === "email")?.labels ?? {}, type: "email", required: true };
    return [email, ...initial.filter((f) => f.key !== "email")].map((f, id) => ({ ...f, id }));
  });
  const nextId = useRef(initial.length + 1);
  const removeButtons = useRef(new Map<number, HTMLButtonElement>());
  const addButton = useRef<HTMLButtonElement>(null);
  const set = (id: number, patch: Partial<LeadField>) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  // Focus the next row's remove button, or "Añadir" after the last one.
  const remove = (id: number) => {
    const i = rows.findIndex((r) => r.id === id);
    const next = rows[i + 1];
    flushSync(() => setRows((rs) => rs.filter((r) => r.id !== id)));
    (next === undefined ? addButton.current : removeButtons.current.get(next.id))?.focus();
  };
  const full = rows.length >= MAX_LEAD_FIELDS;
  const labelInputs = (row: FieldRow, i: number) => (
    <div className={cx(styles.labels, styles.cell)}>
      {locales.map((l) => {
        const name = `fields.${i}.labels.${l.code}`;
        return (
          <Field key={l.code} label={fill(t.label, { lang: l.label })} error={errors?.[name]}>
            {(p) => (
              <Input
                {...p}
                name={name}
                lang={l.code}
                value={row.labels[l.code] ?? ""}
                onChange={(e) => set(row.id, { labels: { ...row.labels, [l.code]: e.target.value } })}
              />
            )}
          </Field>
        );
      })}
    </div>
  );

  return (
    <fieldset className={styles.plain}>
      <legend className={styles.legend}>{t.fields}</legend>
      <p className={styles.help}>{t.fieldsHelp}</p>
      <ol className={styles.items}>
        {rows.map((row, i) =>
          i === 0 ? (
            <li key={row.id} className={styles.item}>
              <fieldset className={styles.plain}>
                <legend className="bc-sr-only">{`${t.field} ${i + 1}: email`}</legend>
                <p className={styles.fixed}>
                  <Icon name="lock" size="sm" />
                  <span className={styles.mono}>email</span>
                  <span>{t.types.email}</span>
                  <span>{t.emailFixed}</span>
                </p>
                <input type="hidden" name="fields.0.key" value="email" />
                <input type="hidden" name="fields.0.type" value="email" />
                <input type="hidden" name="fields.0.required" value="on" />
                {labelInputs(row, i)}
              </fieldset>
            </li>
          ) : (
            <li key={row.id} className={styles.item}>
              <fieldset className={styles.row}>
                <legend className="bc-sr-only">{`${t.field} ${i + 1}`}</legend>
                <Field className={styles.cell} label={t.key} error={errors?.[`fields.${i}.key`]}>
                  {(p) => (
                    <Input
                      {...p}
                      name={`fields.${i}.key`}
                      value={row.key}
                      onChange={(e) => set(row.id, { key: e.target.value })}
                      autoComplete="off"
                      spellCheck={false}
                      className={styles.mono}
                    />
                  )}
                </Field>
                <Field className={styles.cell} label={t.type}>
                  {(p) => (
                    <Select
                      {...p}
                      name={`fields.${i}.type`}
                      value={row.type}
                      onChange={(e) => set(row.id, { type: e.target.value as LeadFieldType })}
                    >
                      {(["text", "email", "phone", "textarea"] as const).map((type) => (
                        <option key={type} value={type}>
                          {t.types[type]}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <span className={cx(styles.checkCell, styles.cell)}>
                  <Checkbox
                    name={`fields.${i}.required`}
                    label={t.required}
                    checked={row.required}
                    onChange={(e) => set(row.id, { required: e.target.checked })}
                  />
                </span>
                <IconButton
                  ref={(node) => {
                    if (node) removeButtons.current.set(row.id, node);
                    else removeButtons.current.delete(row.id);
                  }}
                  icon="x"
                  iconSize="sm"
                  label={fill(t.remove, { name: row.key || `${i + 1}` })}
                  className={styles.remove}
                  onClick={() => remove(row.id)}
                />
                {labelInputs(row, i)}
              </fieldset>
            </li>
          ),
        )}
      </ol>
      <div>
        <Button
          ref={addButton}
          size="sm"
          icon="plus"
          disabled={full}
          disabledReason={full ? fill(t.max, { max: String(MAX_LEAD_FIELDS) }) : undefined}
          onClick={() => {
            const id = nextId.current++;
            setRows((rs) => [...rs, { id, key: "", labels: {}, type: "text", required: false }]);
          }}
        >
          {t.add}
        </Button>
      </div>
    </fieldset>
  );
}

function Headers({
  initial,
  errors,
  texts: t,
}: {
  initial: WebhookHeader[];
  errors?: Partial<Record<string, string>>;
  texts: LeadFormTexts["webhook"];
}) {
  // A saved secret starts with an empty value: its stored value never reaches the browser.
  const [rows, setRows] = useState<HeaderRow[]>(() =>
    initial.map((h, id) =>
      h.secret
        ? { id, name: h.name, value: "", secret: true, saved: true, wasSaved: true }
        : { id, name: h.name, value: h.value, secret: false, saved: false, wasSaved: false },
    ),
  );
  const nextId = useRef(initial.length);
  const removeButtons = useRef(new Map<number, HTMLButtonElement>());
  const valueInputs = useRef(new Map<number, HTMLInputElement>());
  const addButton = useRef<HTMLButtonElement>(null);
  const set = (id: number, patch: Partial<HeaderRow>) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const remove = (id: number) => {
    const i = rows.findIndex((r) => r.id === id);
    const next = rows[i + 1];
    flushSync(() => setRows((rs) => rs.filter((r) => r.id !== id)));
    (next === undefined ? addButton.current : removeButtons.current.get(next.id))?.focus();
  };
  const replace = (id: number) => {
    flushSync(() => set(id, { saved: false, value: "" }));
    valueInputs.current.get(id)?.focus();
  };

  return (
    <fieldset className={styles.plain}>
      <legend className={styles.legend}>{t.headers}</legend>
      <p className={styles.help}>{t.headersHelp}</p>
      {rows.length === 0 ? (
        <p className={styles.help}>{t.headersEmpty}</p>
      ) : (
        <ol className={styles.items}>
          {rows.map((row, i) => {
            const base = `webhook.headers.${i}`;
            return (
              <li key={row.id} className={styles.item}>
                <fieldset className={styles.headerRow}>
                  <legend className="bc-sr-only">{`${t.header} ${i + 1}`}</legend>
                  {row.wasSaved ? (
                    // The name of a saved secret is bound to its encryption: read-only.
                    <div className={cx(styles.readOnly, styles.cell)}>
                      <span className={styles.fakeLabel}>{t.name}</span>
                      <span className={styles.readOnlyValue}>{row.name}</span>
                      <input type="hidden" name={`${base}.name`} value={row.name} />
                    </div>
                  ) : (
                    <Field className={styles.cell} label={t.name} error={errors?.[`${base}.name`]}>
                      {(p) => (
                        <Input
                          {...p}
                          name={`${base}.name`}
                          value={row.name}
                          onChange={(e) => set(row.id, { name: e.target.value })}
                          autoComplete="off"
                          spellCheck={false}
                          className={styles.mono}
                        />
                      )}
                    </Field>
                  )}
                  {row.saved ? (
                    <div className={cx(styles.readOnly, styles.cell)}>
                      <span className={styles.fakeLabel}>{t.value}</span>
                      <span className={styles.secret}>
                        <span className={styles.savedText}>
                          <Icon name="lock" size="sm" />
                          {t.saved}
                        </span>
                        <Button size="sm" onClick={() => replace(row.id)}>
                          {t.replace}
                        </Button>
                      </span>
                      <input type="hidden" name={`${base}.keep`} value="1" />
                    </div>
                  ) : (
                    <Field className={styles.cell} label={t.value} error={errors?.[`${base}.value`]}>
                      {(p) => (
                        <span className={styles.valueRow}>
                          <Input
                            {...p}
                            ref={(node) => {
                              if (node) valueInputs.current.set(row.id, node);
                              else valueInputs.current.delete(row.id);
                            }}
                            type={row.secret ? "password" : "text"}
                            name={`${base}.value`}
                            value={row.value}
                            onChange={(e) => set(row.id, { value: e.target.value })}
                            autoComplete={row.secret ? "new-password" : "off"}
                            spellCheck={false}
                            className={cx(styles.mono, styles.grow)}
                          />
                          {row.wasSaved && (
                            <Button size="sm" variant="ink" onClick={() => set(row.id, { saved: true, value: "" })}>
                              {t.keep}
                            </Button>
                          )}
                        </span>
                      )}
                    </Field>
                  )}
                  <span className={cx(styles.checkCell, styles.cell)}>
                    {row.wasSaved ? (
                      <>
                        <Checkbox label={t.secret} defaultChecked disabled />
                        <input type="hidden" name={`${base}.secret`} value="on" />
                      </>
                    ) : (
                      <Checkbox
                        name={`${base}.secret`}
                        label={t.secret}
                        checked={row.secret}
                        onChange={(e) => set(row.id, { secret: e.target.checked })}
                      />
                    )}
                  </span>
                  <IconButton
                    ref={(node) => {
                      if (node) removeButtons.current.set(row.id, node);
                      else removeButtons.current.delete(row.id);
                    }}
                    icon="x"
                    iconSize="sm"
                    label={fill(t.remove, { name: row.name || `${i + 1}` })}
                    className={styles.remove}
                    onClick={() => remove(row.id)}
                  />
                </fieldset>
              </li>
            );
          })}
        </ol>
      )}
      <div>
        <Button
          ref={addButton}
          size="sm"
          icon="plus"
          onClick={() => {
            const id = nextId.current++;
            setRows((rs) => [...rs, { id, name: "", value: "", secret: false, saved: false, wasSaved: false }]);
          }}
        >
          {t.add}
        </Button>
      </div>
    </fieldset>
  );
}