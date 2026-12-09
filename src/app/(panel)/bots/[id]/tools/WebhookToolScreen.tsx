"use client";

import { useActionState, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import type { Messages } from "@/platform/i18n";
import { Button } from "@/ui/controls/Button";
import { Checkbox } from "@/ui/controls/Checkbox";
import { Field } from "@/ui/controls/Field";
import { IconButton } from "@/ui/controls/IconButton";
import { Input } from "@/ui/controls/Input";
import { Select } from "@/ui/controls/Select";
import { Switch } from "@/ui/controls/Switch";
import { Textarea } from "@/ui/controls/Textarea";
import { Card } from "@/ui/data/Card";
import { ConfirmDialog } from "@/ui/feedback/ConfirmDialog";
import { InlineAlert } from "@/ui/feedback/InlineAlert";
import { PageHeader } from "@/ui/layout/PageHeader";
import type { FormAction } from "@/ui/templates/form-action";
import { fill } from "@/ui/templates/fill";
import { Headers } from "@/ui/templates/leads/LeadFormEditor";
import { SubmitButton } from "@/ui/templates/SubmitButton";

import { useAttempts } from "../../../_attempts";
import { CONTEXT_SOURCES, EXAMPLE_SCHEMA, propertyNames, type ContextRow, type ToolEditorValues } from "./_editor";
import type { ToolFormState, ToolTestState } from "./actions";
import styles from "./tools.module.css";

type Texts = Messages["tools"]["editor"];
type Notice = { tone: "success" | "danger"; text: string };

export type WebhookToolScreenProps = {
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
  action: (previous: ToolFormState, formData: FormData) => Promise<ToolFormState>;
  /** Only for a saved tool: the test, the delete and the tool's own name. */
  saved?: {
    name: string;
    exampleInput: string;
    testAction: (previous: ToolTestState, formData: FormData) => Promise<ToolTestState>;
    deleteAction: FormAction;
  };
};

/** The webhook editor of a bot's tool, with its test and delete when the tool is saved. Admin only. */
export function WebhookToolScreen({ title, subtitle, backHref, backLabel, initial, notice, limits, texts, action, saved }: WebhookToolScreenProps) {
  const [state, save] = useActionState(action, {});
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
        <ToolForm
          key={attempt}
          initial={state.values ?? initial}
          errors={state.errors}
          schemaPath={state.schemaPath}
          notice={state.notice ?? notice}
          limits={limits}
          texts={texts}
          action={save}
        />
        {saved !== undefined && (
          <div className={styles.side}>
            {/* A new saved schema starts the test over: its example, and no result of the old one. */}
            <TestPanel key={saved.exampleInput} texts={texts} example={saved.exampleInput} action={saved.testAction} />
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
  return children === undefined ? null : (
    <InlineAlert tone="danger" role="alert">
      {children}
    </InlineAlert>
  );
}

function ToolForm({
  initial,
  errors,
  schemaPath,
  notice,
  limits,
  texts: t,
  action,
}: {
  initial: ToolEditorValues;
  errors?: Partial<Record<string, string>>;
  schemaPath?: string;
  notice?: Notice;
  limits: WebhookToolScreenProps["limits"];
  texts: Texts;
  action: (formData: FormData) => void;
}) {
  const [url, setUrl] = useState(initial.url);
  const [method, setMethod] = useState(initial.method);
  const [schema, setSchema] = useState(initial.inputSchema);
  // The origin the secrets were saved for: a different one drops them on save, and the admin is told before.
  const [savedOrigin] = useState(() => originOf(initial.url));
  const hasSecrets = initial.headers.some((h) => h.secret && h.pending !== true);
  const origin = originOf(url);
  const moved = hasSecrets && savedOrigin !== null && origin !== null && origin !== savedOrigin;

  const [recorded, setRecorded] = useState(() => new Set(initial.recordFields));
  const properties = propertyNames(schema);

  return (
    // noValidate: the panel words its own refusals (es/en), not the browser's bubbles.
    <form action={action} noValidate className={styles.form}>
      {notice && (
        // InlineAlert's role prop, not a DOM element that could be an <output>.
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        <InlineAlert tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
          {notice.text}
        </InlineAlert>
      )}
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

function TestPanel({ texts: t, example, action }: { texts: Texts; example: string; action: (previous: ToolTestState, formData: FormData) => Promise<ToolTestState> }) {
  const [state, run] = useActionState(action, {});
  const [input, setInput] = useState(example);
  const captionId = useId();
  const { result } = state;

  return (
    <Card title={t.test.title}>
      <form action={run} className={styles.stack}>
        <InlineAlert tone="warn">{t.test.help}</InlineAlert>
        <Field label={t.test.input} error={state.inputError}>
          {(p) => (
            <Textarea
              {...p}
              name="input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              rows={6}
              className={styles.schema}
            />
          )}
        </Field>
        {/* Each message carries its own role: a live region around them would announce them twice. */}
        <div className={styles.stack}>
          {result?.issues !== undefined && (
            // InlineAlert's role prop, not a DOM element that could be an <output>.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            <InlineAlert tone="warn" role="status">
              <span>{t.test.issues}</span>
              <ul className={styles.issues}>
                {result.issues.map((issue) => (
                  <li key={issue.field}>
                    <code className={styles.path}>{issue.field}</code> · {issue.text}
                  </li>
                ))}
              </ul>
            </InlineAlert>
          )}
          {result !== undefined && result.issues === undefined &&
            (result.ok ? (
              // InlineAlert's role prop, not a DOM element that could be an <output>.
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
              <InlineAlert tone="success" role="status">
                {fill(t.test.ok, { status: String(result.status ?? ""), duration: result.duration })}
              </InlineAlert>
            ) : (
              <InlineAlert tone="danger" role="alert">
                <code className={styles.path}>{result.code}</code> {result.codeText} {fill(t.test.failedAfter, { duration: result.duration })}
              </InlineAlert>
            ))}
          {result?.preview !== undefined && result.issues === undefined && (
            <div className={styles.stack}>
              <span id={captionId} className={styles.legend}>
                {t.test.preview}
              </span>
              {/* Text only: React escapes it, and nothing here ever renders a response as HTML. */}
              {/* A scrollable region has to be reachable from the keyboard, and has to have a name. */}
              {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
              <section aria-labelledby={captionId} className={styles.preview} tabIndex={0}>
                <pre className={styles.code}>{result.preview === "" ? t.test.previewEmpty : result.preview}</pre>
              </section>
            </div>
          )}
        </div>
        <div>
          <SubmitButton variant="secondary" icon="send" pendingLabel={t.test.running}>
            {t.test.run}
          </SubmitButton>
        </div>
      </form>
    </Card>
  );
}
