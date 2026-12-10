"use client";

import { useActionState, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { ResultFocus } from "../../a11y/ResultFocus";
import { Button } from "../../controls/Button";
import { Checkbox } from "../../controls/Checkbox";
import { Field } from "../../controls/Field";
import { IconButton } from "../../controls/IconButton";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { Switch } from "../../controls/Switch";
import { Textarea } from "../../controls/Textarea";
import { Card } from "../../data/Card";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusSlot } from "../../feedback/StatusSlot";
import { PageHeader } from "../../layout/PageHeader";
import { useAttempts } from "../attempts";
import type { FormAction } from "../form-action";
import { fill } from "../fill";
import { Headers, type HeadersTexts } from "../leads/LeadFormEditor";
import type { WebhookHeader } from "../leads/lead-form";
import { SubmitButton } from "../SubmitButton";
import { ToolTestPanel, type ToolTestAction, type ToolTestState, type ToolTestTexts } from "./ToolTestPanel";
import styles from "./tools.module.css";
import { CONTEXT_SOURCES, EXAMPLE_SCHEMA, propertyNames, type ContextRow, type ContextSource, type ToolEditorValues } from "./webhook-editor";

type Notice = { tone: "success" | "danger"; text: string };

/** The result of a save: what the editor is rebuilt from. */
export type WebhookFormState<H = WebhookHeader> = {
  /** By the editor's field names (`name`, `headers.0.value`, `context.1.key`…). */
  errors?: Partial<Record<string, string>>;
  /** The JSON Pointer of the schema's refusal, shown beside its text. */
  schemaPath?: string;
  notice?: Notice;
  /** The whole editor as it is rebuilt from after a save or a refusal. A result's headers have no field for a secret's value. */
  values?: ToolEditorValues<H>;
};

export type WebhookFormAction = (previous: WebhookFormState, formData: FormData) => Promise<WebhookFormState>;

/** The editor's texts: what `Messages["tools"]["editor"]` has, and a bit more that the editor does not read. */
export type WebhookEditorTexts = {
  save: string;
  saving: string;
  tool: { title: string; meta: string; name: string; nameHelp: string; description: string; descriptionHelp: string; enabled: string; enabledHelp: string };
  request: {
    title: string;
    meta: string;
    method: string;
    methods: { POST: string; GET: string };
    url: string;
    urlHelp: string;
    timeout: string;
    timeoutHelp: string;
    reentry: string;
  };
  headers: HeadersTexts;
  schema: { title: string; meta: string; label: string; help: string; atPath: string; example: string; useExample: string };
  context: {
    title: string;
    help: string;
    empty: string;
    key: string;
    source: string;
    sources: Record<ContextSource, string>;
    add: string;
    max: string;
    remove: string;
  };
  privacy: { title: string; personalData: string; personalDataHelp: string; record: string; recordHelp: string; recordEmpty: string };
  test: ToolTestTexts;
  remove: { title: string; help: string; trigger: string; dialogTitle: string; dialogDescription: string; confirm: string; cancel: string };
};
type Texts = WebhookEditorTexts;

export type WebhookEditorProps = {
  title: string;
  subtitle: string;
  backHref: string;
  backLabel: string;
  initial: ToolEditorValues;
  /** The notice a page opens with (a created tool). */
  notice?: Notice;
  /** The limits the texts quote, already formatted. */
  limits: { reserved: string; maxActive: string; maxProperties: string; maxContext: string; timeoutMin: string; timeoutMax: string };
  texts: Texts;
  action: WebhookFormAction;
  /** The result the editor opens with: errors, a schema path or a notice (the gallery shows its states with it). */
  initialState?: WebhookFormState;
  /** The URL the saved secrets were written for. Only when it is not `initial.url`; the gallery shows the host-change warning with it. */
  savedUrl?: string;
  /** Only for a saved tool: the test, the delete and the tool's own name. */
  saved?: {
    name: string;
    exampleInput: string;
    testAction: ToolTestAction;
    deleteAction: FormAction;
    /** A test result the panel opens with. */
    initialTest?: ToolTestState;
  };
};

/** The client part of WebhookEditorTemplate: rendered only through it, which makes the headers safe first. */
export function WebhookEditorForm({
  title,
  subtitle,
  backHref,
  backLabel,
  initial,
  notice,
  limits,
  texts,
  action,
  initialState,
  savedUrl,
  saved,
}: WebhookEditorProps) {
  const [state, save] = useActionState(action, initialState ?? {});
  const shown = state.notice ?? notice;
  // Every save result remounts the editor from the state the action sends back: React resets a form once its
  // action ends, and a fresh mount renders what the state says (as the contact form's editor does).
  const [attempt] = useAttempts(state);

  return (
    <>
      <div>
        <Button variant="ink" href={backHref} icon="chevron-left">
          {backLabel}
        </Button>
      </div>
      <PageHeader title={title} subtitle={subtitle} />
      <div className={saved === undefined ? `${styles.layout} ${styles.alone}` : styles.layout}>
        <div className={styles.form}>
          {/* Outside what each result mounts again, so its live region is already there. */}
          <ResultFocus result={state}>
            <StatusSlot tone={shown?.tone}>{shown?.text}</StatusSlot>
            <ToolForm
              key={attempt}
              initial={state.values ?? initial}
              // Once a result has rebuilt the editor, its own URL is the one the secrets belong to.
              savedUrl={state.values === undefined ? savedUrl : undefined}
              errors={state.errors}
              schemaPath={state.schemaPath}
              limits={limits}
              texts={texts}
              action={save}
            />
          </ResultFocus>
        </div>
        {saved !== undefined && (
          <div className={styles.side}>
            {/* A new saved schema starts the test over: its example, and no result of the old one. */}
            <ToolTestPanel key={saved.exampleInput} texts={texts.test} example={saved.exampleInput} action={saved.testAction} initial={saved.initialTest} />
            <Card title={texts.remove.title}>
              <div className={styles.stack}>
                <p className={styles.note}>{texts.remove.help}</p>
                <div>
                  <ConfirmDialog
                    trigger={{ label: texts.remove.trigger, variant: "danger" }}
                    title={fill(texts.remove.dialogTitle, { name: saved.name })}
                    description={texts.remove.dialogDescription}
                    confirmLabel={texts.remove.confirm}
                    cancelLabel={texts.remove.cancel}
                    destructive
                    action={saved.deleteAction}
                  />
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}

/** The scheme, host and port of a URL: what a saved secret is tied to. Null while it is not a URL. */
function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** A refusal under a control that has no field of its own (a switch, a group). */
function Refusal({ children }: { children: string | undefined }) {
  return <StatusSlot tone="danger">{children}</StatusSlot>;
}

function ToolForm({
  initial,
  savedUrl,
  errors,
  schemaPath,
  limits,
  texts: t,
  action,
}: {
  initial: ToolEditorValues;
  savedUrl?: string;
  errors?: Partial<Record<string, string>>;
  schemaPath?: string;
  limits: WebhookEditorProps["limits"];
  texts: Texts;
  action: (formData: FormData) => void;
}) {
  const [url, setUrl] = useState(initial.url);
  const [method, setMethod] = useState(initial.method);
  const [schema, setSchema] = useState(initial.inputSchema);
  // The origin the secrets were saved for: a different one drops them on save, and the admin is told before.
  const [savedOrigin] = useState(() => originOf(savedUrl ?? initial.url));
  const hasSecrets = initial.headers.some((h) => h.secret && h.pending !== true);
  const origin = originOf(url);
  const moved = hasSecrets && savedOrigin !== null && origin !== null && origin !== savedOrigin;

  const [recorded, setRecorded] = useState(() => new Set(initial.recordFields));
  const properties = propertyNames(schema);

  return (
    // noValidate: the panel words its own refusals (es/en), not the browser's bubbles.
    <form action={action} noValidate className={styles.form}>
      <Card title={t.tool.title} aside={t.tool.meta}>
        <div className={styles.stack}>
          <Field label={t.tool.name} help={fill(t.tool.nameHelp, { reserved: limits.reserved })} error={errors?.name}>
            {(p) => <Input {...p} name="name" defaultValue={initial.name} autoComplete="off" spellCheck={false} className={styles.mono} />}
          </Field>
          <Field label={t.tool.description} help={t.tool.descriptionHelp} error={errors?.description}>
            {(p) => <Textarea {...p} name="description" defaultValue={initial.description} rows={4} />}
          </Field>
          <div>
            <Switch
              name="enabled"
              label={t.tool.enabled}
              description={fill(t.tool.enabledHelp, { max: limits.maxActive })}
              defaultChecked={initial.enabled}
            />
            <Refusal>{errors?.enabled}</Refusal>
          </div>
        </div>
      </Card>
      <Card title={t.request.title} aside={t.request.meta}>
        <div className={styles.stack}>
          <Field label={t.request.method}>
            {(p) => (
              <Select {...p} name="method" value={method} onChange={(e) => setMethod(e.target.value === "GET" ? "GET" : "POST")}>
                {(["POST", "GET"] as const).map((m) => (
                  <option key={m} value={m}>
                    {t.request.methods[m]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t.request.url} help={t.request.urlHelp} error={errors?.url}>
            {(p) => (
              <Input
                {...p}
                type="url"
                name="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className={styles.mono}
              />
            )}
          </Field>
          <Field
            label={t.request.timeout}
            help={fill(t.request.timeoutHelp, { min: limits.timeoutMin, max: limits.timeoutMax })}
            error={errors?.timeoutSeconds}
          >
            {(p) => (
              <Input
                {...p}
                type="number"
                name="timeoutSeconds"
                inputMode="decimal"
                min={limits.timeoutMin}
                max={limits.timeoutMax}
                step="any"
                defaultValue={initial.timeoutSeconds}
                className={styles.seconds}
              />
            )}
          </Field>
          {moved && (
            // InlineAlert's role prop, not a DOM element that could be an <output>.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            <InlineAlert tone="warn" role="status">
              {t.request.reentry}
            </InlineAlert>
          )}
          <Headers initial={initial.headers} errors={errors} texts={t.headers} prefix="headers" />
        </div>
      </Card>
      <Card title={t.schema.title} aside={t.schema.meta}>
        <div className={styles.stack}>
          <Field
            label={t.schema.label}
            help={fill(t.schema.help, { max: limits.maxProperties })}
            error={
              errors?.inputSchema === undefined ? undefined : (
                <>
                  {errors.inputSchema}
                  {schemaPath !== undefined && (
                    <>
                      {" "}
                      <code className={styles.path}>{fill(t.schema.atPath, { path: schemaPath })}</code>
                    </>
                  )}
                </>
              )
            }
          >
            {(p) => (
              <Textarea
                {...p}
                name="inputSchema"
                value={schema}
                onChange={(e) => setSchema(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className={styles.schema}
              />
            )}
          </Field>
          <div className={styles.tools}>
            <Button size="sm" onClick={() => setSchema(EXAMPLE_SCHEMA)}>
              {t.schema.useExample}
            </Button>
            <details className={styles.example}>
              <summary>{t.schema.example}</summary>
              <pre className={styles.code}>{EXAMPLE_SCHEMA}</pre>
            </details>
          </div>
        </div>
      </Card>
      <Card title={t.context.title}>
        <ContextFields initial={initial.context} max={Number(limits.maxContext)} errors={errors} texts={t.context} />
      </Card>
      <Card title={t.privacy.title}>
        <div className={styles.stack}>
          <Checkbox name="personalData" label={t.privacy.personalData} description={t.privacy.personalDataHelp} defaultChecked={initial.personalData} />
          <fieldset className={styles.plain}>
            <legend className={styles.legend}>{t.privacy.record}</legend>
            <p className={styles.help}>{t.privacy.recordHelp}</p>
            {properties.length === 0 ? (
              <p className={styles.help}>{t.privacy.recordEmpty}</p>
            ) : (
              properties.map((name) => (
                <Checkbox
                  key={name}
                  name="recordFields"
                  value={name}
                  label={<span className={styles.mono}>{name}</span>}
                  checked={recorded.has(name)}
                  onChange={(e) =>
                    setRecorded((current) => {
                      const next = new Set(current);
                      if (e.target.checked) next.add(name);
                      else next.delete(name);
                      return next;
                    })
                  }
                />
              ))
            )}
            <Refusal>{errors?.recordFields}</Refusal>
          </fieldset>
        </div>
      </Card>
      <div className={styles.footer}>
        <SubmitButton pendingLabel={t.saving}>{t.save}</SubmitButton>
      </div>
    </form>
  );
}

type ContextEntry = ContextRow & { id: number };

function ContextFields({
  initial,
  max,
  errors,
  texts: t,
}: {
  initial: ContextRow[];
  max: number;
  errors?: Partial<Record<string, string>>;
  texts: Texts["context"];
}) {
  const [rows, setRows] = useState<ContextEntry[]>(() => initial.map((row, id) => ({ ...row, id })));
  const nextId = useRef(initial.length);
  const addButton = useRef<HTMLButtonElement>(null);
  const set = (id: number, patch: Partial<ContextRow>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const full = rows.length >= max;

  return (
    <fieldset className={styles.plain}>
      <legend className="bc-sr-only">{t.title}</legend>
      <p className={styles.help}>{fill(t.help, { max: String(max) })}</p>
      {rows.length === 0 ? (
        <p className={styles.help}>{t.empty}</p>
      ) : (
        <ol className={styles.items}>
          {rows.map((row, i) => (
            <li key={row.id} className={styles.item}>
              <fieldset className={styles.contextRow}>
                <legend className="bc-sr-only">{`${t.title} ${i + 1}`}</legend>
                <Field className={styles.cell} label={t.key} error={errors?.[`context.${i}.key`]}>
                  {(p) => (
                    <Input
                      {...p}
                      name={`context.${i}.key`}
                      value={row.key}
                      onChange={(e) => set(row.id, { key: e.target.value })}
                      autoComplete="off"
                      spellCheck={false}
                      className={styles.mono}
                    />
                  )}
                </Field>
                <Field className={styles.cell} label={t.source}>
                  {(p) => (
                    <Select
                      {...p}
                      name={`context.${i}.source`}
                      value={row.source}
                      onChange={(e) => set(row.id, { source: CONTEXT_SOURCES.find((s) => s === e.target.value) ?? row.source })}
                    >
                      {CONTEXT_SOURCES.map((source) => (
                        <option key={source} value={source}>
                          {t.sources[source]}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <IconButton
                  icon="x"
                  iconSize="sm"
                  label={fill(t.remove, { name: row.key || `${i + 1}` })}
                  className={styles.remove}
                  onClick={() => {
                    flushSync(() => setRows((rs) => rs.filter((r) => r.id !== row.id)));
                    addButton.current?.focus();
                  }}
                />
              </fieldset>
            </li>
          ))}
        </ol>
      )}
      <Refusal>{errors?.contextFields}</Refusal>
      <div>
        <Button
          ref={addButton}
          size="sm"
          icon="plus"
          disabled={full}
          disabledReason={full ? fill(t.max, { max: String(max) }) : undefined}
          onClick={() => {
            const id = nextId.current++;
            setRows((rs) => [...rs, { id, key: "", source: CONTEXT_SOURCES[0] }]);
          }}
        >
          {t.add}
        </Button>
      </div>
    </fieldset>
  );
}
