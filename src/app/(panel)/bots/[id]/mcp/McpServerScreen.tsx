"use client";

import { useActionState, useId, useState, useTransition } from "react";

import type { Messages } from "@/platform/i18n";
import { Button } from "@/ui/controls/Button";
import { Checkbox } from "@/ui/controls/Checkbox";
import { Field } from "@/ui/controls/Field";
import { Input } from "@/ui/controls/Input";
import { Select } from "@/ui/controls/Select";
import { Switch } from "@/ui/controls/Switch";
import { Textarea } from "@/ui/controls/Textarea";
import { Card } from "@/ui/data/Card";
import { ConfirmDialog } from "@/ui/feedback/ConfirmDialog";
import { InlineAlert } from "@/ui/feedback/InlineAlert";
import { StatusPill } from "@/ui/feedback/StatusPill";
import { PageHeader } from "@/ui/layout/PageHeader";
import type { FormAction } from "@/ui/templates/form-action";
import { fill } from "@/ui/templates/fill";
import { Headers } from "@/ui/templates/leads/LeadFormEditor";
import { SubmitButton } from "@/ui/templates/SubmitButton";

import { useAttempts } from "../../../_attempts";
import shared from "@/ui/templates/tools/tools.module.css";
import type { McpToolView, NameList, RefreshView, ServerEditorValues } from "./_editor";
import type { McpTestState, RefreshState, ServerFormState, ToolOptionsState } from "./actions";
import styles from "./mcp.module.css";

type Texts = Messages["tools"]["mcp"]["editor"];
type Notice = { tone: "success" | "danger"; text: string };

export type McpServerScreenProps = {
  title: string;
  subtitle: string;
  backHref: string;
  backLabel: string;
  initial: ServerEditorValues;
  /** The URL as it is stored, when the server is saved: the form warns as soon as it is typed over. */
  savedUrl?: string;
  /** The notice a page opens with (a created server). */
  notice?: Notice;
  /** The limits the texts quote, already formatted. */
  limits: { timeoutMin: string; timeoutMax: string };
  texts: Texts;
  /** The header rows' words are the webhook editor's. */
  headerTexts: Messages["tools"]["editor"]["headers"];
  action: (previous: ServerFormState, formData: FormData) => Promise<ServerFormState>;
  /** Only for a saved server: its connection, its tools, the test and the delete. */
  saved?: {
    name: string;
    connection: { status: string; lastError?: string };
    tools: McpToolView[];
    /** Already worded: how many tools changed and wait for approval. */
    changedNotice?: string;
    refreshAction: (previous: RefreshState, formData: FormData) => Promise<RefreshState>;
    optionsAction: (previous: ToolOptionsState, formData: FormData) => Promise<ToolOptionsState>;
    testAction: (previous: McpTestState, formData: FormData) => Promise<McpTestState>;
    deleteAction: FormAction;
  };
};

/** The MCP server screen of a bot: its configuration, its tools with the admin's approvals, the test and the delete. Admin only. */
export function McpServerScreen({ title, subtitle, backHref, backLabel, initial, savedUrl, notice, limits, texts, headerTexts, action, saved }: McpServerScreenProps) {
  const [state, save] = useActionState(action, {});
  // Every save result remounts the form from the state the action sends back (as the webhook editor does).
  const [attempt] = useAttempts(state);

  return (
    <>
      <div>
        <Button variant="ink" href={backHref} icon="chevron-left">
          {backLabel}
        </Button>
      </div>
      <PageHeader title={title} subtitle={subtitle} />
      <div className={saved === undefined ? `${shared.layout} ${shared.alone}` : shared.layout}>
        <div className={shared.form}>
          <ServerForm
            key={attempt}
            initial={state.values ?? initial}
            savedUrl={savedUrl}
            errors={state.errors}
            notice={state.notice ?? notice}
            limits={limits}
            texts={texts}
            headerTexts={headerTexts}
            action={save}
          />
          {saved !== undefined && <ToolsCard texts={texts} tools={saved.tools} changedNotice={saved.changedNotice} action={saved.optionsAction} />}
        </div>
        {saved !== undefined && (
          <div className={shared.side}>
            <ConnectCard texts={texts.connect} connection={saved.connection} action={saved.refreshAction} />
            {/* A different list of tools starts the test over: its example, and no result of the old one. */}
            <TestCard
              key={saved.tools.map((tool) => `${tool.remoteName}:${tool.fingerprint}`).join("|")}
              texts={texts.test}
              tools={saved.tools}
              action={saved.testAction}
            />
            <Card title={texts.remove.title}>
              <div className={shared.stack}>
                <p className={shared.note}>{texts.remove.help}</p>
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

/** A refusal under a control that has no field of its own (a switch). */
function Refusal({ children }: { children: string | undefined }) {
  return children === undefined ? null : (
    <InlineAlert tone="danger" role="alert">
      {children}
    </InlineAlert>
  );
}

/** Whether two URLs are the same address, as the core stores it: the parsed form when both parse, the text if not. */
function sameUrl(a: string, b: string): boolean {
  try {
    return new URL(a.trim()).href === new URL(b.trim()).href;
  } catch {
    return a.trim() === b.trim();
  }
}

function ServerForm({
  initial,
  savedUrl,
  errors,
  notice,
  limits,
  texts,
  headerTexts,
  action,
}: {
  initial: ServerEditorValues;
  savedUrl?: string;
  errors?: Partial<Record<string, string>>;
  notice?: Notice;
  limits: McpServerScreenProps["limits"];
  texts: Texts;
  headerTexts: McpServerScreenProps["headerTexts"];
  action: (formData: FormData) => void;
}) {
  const t = texts.server;
  const [url, setUrl] = useState(initial.url);
  // The address the server is saved with: a different one empties its tool list, and a different origin also drops its
  // secrets. The admin is told before saving, not after.
  const stored = savedUrl ?? initial.url;
  const [savedOrigin] = useState(() => originOf(stored));
  const changed = savedUrl !== undefined && !sameUrl(url, savedUrl);
  const hasSecrets = initial.headers.some((h) => h.secret && h.pending !== true);
  const origin = originOf(url);
  const moved = hasSecrets && savedOrigin !== null && origin !== null && origin !== savedOrigin;

  return (
    // noValidate: the panel words its own refusals (es/en), not the browser's bubbles.
    <form action={action} noValidate className={shared.form}>
      {notice && (
        // InlineAlert's role prop, not a DOM element that could be an <output>.
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        <InlineAlert tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
          {notice.text}
        </InlineAlert>
      )}
      <Card title={t.title} aside={t.meta}>
        <div className={shared.stack}>
          <Field label={t.url} help={t.urlHelp} error={errors?.url}>
            {(p) => (
              <Input {...p} type="url" name="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} className={shared.mono} />
            )}
          </Field>
          <Field label={t.prefix} help={t.prefixHelp} error={errors?.prefix}>
            {(p) => <Input {...p} name="prefix" defaultValue={initial.prefix} autoComplete="off" spellCheck={false} className={shared.mono} />}
          </Field>
          <Field label={t.timeout} help={fill(t.timeoutHelp, { min: limits.timeoutMin, max: limits.timeoutMax })} error={errors?.timeoutSeconds}>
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
                className={shared.seconds}
              />
            )}
          </Field>
          {changed && (
            // InlineAlert's role prop, not a DOM element that could be an <output>.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            <InlineAlert tone="warn" role="status">
              {t.urlChanged}
            </InlineAlert>
          )}
          {moved && (
            // InlineAlert's role prop, not a DOM element that could be an <output>.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            <InlineAlert tone="warn" role="status">
              {t.reentry}
            </InlineAlert>
          )}
          <Headers initial={initial.headers} errors={errors} texts={headerTexts} prefix="headers" />
          <div>
            <Switch name="enabled" label={t.enabled} description={t.enabledHelp} defaultChecked={initial.enabled} />
            <Refusal>{errors?.enabled}</Refusal>
          </div>
        </div>
      </Card>
      <div className={shared.footer}>
        <SubmitButton pendingLabel={texts.saving}>{texts.save}</SubmitButton>
      </div>
    </form>
  );
}

/** The names of a listing as one line of text, cut where the action cut them. */
function namesLine(template: string, list: NameList, more: string): string {
  const tail = list.more > 0 ? `, ${fill(more, { count: String(list.more) })}` : "";
  return fill(template, { names: list.names.join(", ") + tail });
}

function RefreshResult({ result, texts: t }: { result: RefreshView; texts: Texts["connect"] }) {
  if (!result.ok) {
    return (
      <InlineAlert tone="danger" role="alert">
        <span>
          {t.failed} <code className={shared.path}>{result.code}</code> {result.text}
        </span>
      </InlineAlert>
    );
  }
  const lines = [
    result.added.names.length > 0 && namesLine(t.added, result.added, t.more),
    result.changed.names.length > 0 && namesLine(t.changed, result.changed, t.more),
    result.removed.names.length > 0 && namesLine(t.removed, result.removed, t.more),
  ].filter((line): line is string => line !== false);
  return (
    // InlineAlert's role prop, not a DOM element that could be an <output>.
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
    <InlineAlert tone="success" role="status">
      <span className={styles.listing}>
        <span>{fill(t.connected, { protocol: result.protocol, server: result.server === null ? "" : fill(t.server, { name: result.server }) })}</span>
        {/* The names come from the server: text, never markup. */}
        {lines.length === 0 ? <span>{t.unchanged}</span> : lines.map((line) => <span key={line}>{line}</span>)}
      </span>
    </InlineAlert>
  );
}

function ConnectCard({
  texts: t,
  connection,
  action,
}: {
  texts: Texts["connect"];
  connection: { status: string; lastError?: string };
  action: (previous: RefreshState, formData: FormData) => Promise<RefreshState>;
}) {
  const [state, run] = useActionState(action, {});
  return (
    <Card title={t.title} aside={t.meta}>
      <form action={run} className={shared.stack}>
        <p className={shared.note}>{t.help}</p>
        <p className={shared.help}>{connection.status}</p>
        {connection.lastError !== undefined && <InlineAlert tone="warn">{connection.lastError}</InlineAlert>}
        {state.result !== undefined && <RefreshResult result={state.result} texts={t} />}
        <div>
          <SubmitButton variant="secondary" icon="refresh" pendingLabel={t.running}>
            {t.run}
          </SubmitButton>
        </div>
      </form>
    </Card>
  );
}

function ToolsCard({
  texts,
  tools,
  changedNotice,
  action,
}: {
  texts: Texts;
  tools: McpToolView[];
  changedNotice?: string;
  action: (previous: ToolOptionsState, formData: FormData) => Promise<ToolOptionsState>;
}) {
  const t = texts.tools;
  // One state for the table: it says which row it is about, and the rows keep their own forms.
  const [state, run] = useActionState(action, {});
  return (
    <Card title={t.title} aside={t.meta} flush>
      <div className={styles.intro}>
        <p className={shared.note}>{t.help}</p>
        {changedNotice !== undefined && (
          // InlineAlert's role prop, not a DOM element that could be an <output>.
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          <InlineAlert tone="warn" role="status">
            {changedNotice}
          </InlineAlert>
        )}
        {tools.length === 0 && <p className={shared.help}>{t.empty}</p>}
      </div>
      {tools.length > 0 && (
        <ul>
          {tools.map((tool) => (
            // Remounted when what the server holds changes, so the controls show what is saved and the row's own state is not lost.
            <ToolRow
              key={`${tool.remoteName}:${tool.fingerprint}:${tool.enabled}:${tool.personalData}:${tool.recordFields.join(",")}`}
              tool={tool}
              texts={texts}
              state={state.remoteName === tool.remoteName ? state : undefined}
              action={run}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The description of a tool that is on, when longer than this, is clamped to a few lines until the admin asks for the rest. */
const CLAMP_FROM = 240;

/** A block of text that scrolls: it has to be reachable from the keyboard, and has to have a name. */
function CodeBlock({ label, children }: { label: string; children: string }) {
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <section aria-label={label} className={shared.preview} tabIndex={0}>
      <pre className={shared.code}>{children}</pre>
    </section>
  );
}

function ToolRow({ tool, texts, state, action }: { tool: McpToolView; texts: Texts; state?: ToolOptionsState; action: (formData: FormData) => void }) {
  const t = texts.tools;
  const [pending, send] = useTransition();
  const [open, setOpen] = useState(false);
  // What the admin has marked is kept in the row, and the form is sent from `onSubmit` rather than as a form action: React
  // resets a form once its action ends, and a controlled checkbox goes back to what it had when it mounted. A refused save
  // must leave the controls as marked, and a saved one must not look off until the server's new data arrives.
  const [enabled, setEnabled] = useState(tool.enabled);
  const [personalData, setPersonalData] = useState(tool.personalData);
  const [recorded, setRecorded] = useState(() => new Set(tool.recordFields));
  const [touched, setTouched] = useState(false);
  const descriptionId = useId();
  const errorsId = useId();
  // The answer of the last save belongs to the text it was about, and to the controls as they were left: a new listing
  // that changes the tool, or the admin marking something else, takes it away.
  const answer = !touched && state !== undefined && (state.fingerprint === undefined || state.fingerprint === tool.fingerprint) ? state : undefined;
  const failed = answer?.errors !== undefined;
  // A tool that is not on yet, or changed, is being approved: all of its text is shown. Only a tool already on is clamped.
  const long = tool.enabled && tool.changed === undefined && tool.description.length > CLAMP_FROM;
  const clamped = long && !open;

  return (
    <li className={styles.tool}>
      <div className={styles.toolHead}>
        <span className={styles.names}>
          {/* All of it comes from the server: React renders it as text. */}
          <span className={styles.exposed}>{tool.exposedName}</span>
          {tool.remoteName !== tool.exposedName && <span className={styles.remote}>{fill(t.remote, { name: tool.remoteName })}</span>}
          {tool.title !== undefined && <span className={styles.reason}>{tool.title}</span>}
        </span>
        <span className={styles.pills}>
          {tool.changed !== undefined && <StatusPill tone="warn">{t.changed}</StatusPill>}
          {!tool.supported && <StatusPill tone="neutral">{t.unavailable}</StatusPill>}
          <StatusPill tone={tool.enabled ? "ok" : "neutral"}>{tool.enabled ? t.on : t.off}</StatusPill>
        </span>
      </div>
      <p id={descriptionId} className={clamped ? `${styles.description} ${styles.clamped}` : styles.description}>
        {tool.description}
      </p>
      {long && (
        <div>
          <Button size="sm" variant="ink" aria-expanded={open} aria-controls={descriptionId} onClick={() => setOpen(!open)}>
            {open ? t.showLess : t.showMore}
          </Button>
        </div>
      )}
      {!tool.supported && tool.reason !== undefined && <p className={styles.reason}>{t.reasons[tool.reason]}</p>}
      {tool.changed === undefined ? (
        // Open while the tool is off: that is when the admin approves it, and the model reads all of this.
        <details className={styles.compare} open={!tool.enabled}>
          <summary>{t.schema}</summary>
          <CodeBlock label={t.schema}>{tool.schema}</CodeBlock>
        </details>
      ) : (
        <details className={styles.compare} open>
          <summary>{t.compare}</summary>
          <div className={styles.sides}>
            <Side title={t.before} description={tool.changed.before.description} schema={tool.changed.before.schema} texts={t} />
            <Side title={t.after} description={tool.description} schema={tool.schema} texts={t} />
          </div>
        </details>
      )}
      <form
        className={styles.rowForm}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          // The answer is about the controls as they are sent.
          setTouched(false);
          send(() => action(data));
        }}
      >
        <input type="hidden" name="remoteName" value={tool.remoteName} />
        {/* What the admin sees is what they approve: the core refuses to turn the tool on if this is no longer its text. */}
        <input type="hidden" name="fingerprint" value={tool.fingerprint} />
        <fieldset className={styles.rowForm} disabled={!tool.supported}>
          <legend className="bc-sr-only">{tool.exposedName}</legend>
          <div className={styles.options}>
            <Switch
              name="enabled"
              label={t.enabled}
              description={t.enabledHelp}
              checked={enabled}
              onChange={(e) => {
                setEnabled(e.target.checked);
                setTouched(true);
              }}
              aria-invalid={failed || undefined}
              aria-describedby={failed ? errorsId : undefined}
            />
            <Checkbox
              name="personalData"
              label={t.personalData}
              description={t.personalDataHelp}
              checked={personalData}
              onChange={(e) => {
                setPersonalData(e.target.checked);
                setTouched(true);
              }}
            />
          </div>
          <fieldset className={shared.plain} aria-describedby={failed ? errorsId : undefined}>
            <legend className={shared.legend}>{t.record}</legend>
            {tool.properties.length === 0 ? (
              <span className={shared.help}>{t.recordEmpty}</span>
            ) : (
              <div className={styles.fields}>
                {tool.properties.map((name) => (
                  <Checkbox
                    key={name}
                    name="recordFields"
                    value={name}
                    label={<span className={shared.mono}>{name}</span>}
                    checked={recorded.has(name)}
                    onChange={(e) => {
                      const next = new Set(recorded);
                      if (e.target.checked) next.add(name);
                      else next.delete(name);
                      setRecorded(next);
                      setTouched(true);
                    }}
                  />
                ))}
              </div>
            )}
          </fieldset>
        </fieldset>
        {answer?.errors !== undefined && (
          <div id={errorsId} className={styles.errors}>
            {answer.errors.map((error) => (
              <InlineAlert key={error} tone="danger" role="alert">
                {error}
              </InlineAlert>
            ))}
          </div>
        )}
        {answer?.saved && (
          // InlineAlert's role prop, not a DOM element that could be an <output>.
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          <InlineAlert tone="success" role="status">
            {t.saved}
          </InlineAlert>
        )}
        {tool.supported && (
          <div>
            <Button type="submit" variant="secondary" size="sm" loading={pending} loadingLabel={t.saving}>
              {t.save}
            </Button>
          </div>
        )}
      </form>
    </li>
  );
}

function Side({ title, description, schema, texts: t }: { title: string; description: string; schema: string; texts: Texts["tools"] }) {
  return (
    <div className={styles.side}>
      <span className={shared.legend}>{title}</span>
      <span className={shared.help}>{t.description}</span>
      <p className={styles.description}>{description}</p>
      <span className={shared.help}>{t.schema}</span>
      <CodeBlock label={`${title}: ${t.schema}`}>{schema}</CodeBlock>
    </div>
  );
}

function TestCard({ texts: t, tools, action }: { texts: Texts["test"]; tools: McpToolView[]; action: (previous: McpTestState, formData: FormData) => Promise<McpTestState> }) {
  const [state, run] = useActionState(action, {});
  const [selected, setSelected] = useState(tools[0]?.remoteName ?? "");
  const [input, setInput] = useState(tools[0]?.example ?? "{}");
  const captionId = useId();
  const { result } = state;

  if (tools.length === 0) {
    return (
      <Card title={t.title}>
        <p className={shared.note}>{t.noTools}</p>
      </Card>
    );
  }

  return (
    <Card title={t.title}>
      <form action={run} className={shared.stack}>
        <InlineAlert tone="warn">{t.help}</InlineAlert>
        <Field label={t.tool} error={state.toolError}>
          {(p) => (
            <Select
              {...p}
              name="tool"
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                setInput(tools.find((tool) => tool.remoteName === e.target.value)?.example ?? "{}");
              }}
            >
              {tools.map((tool) => (
                <option key={tool.remoteName} value={tool.remoteName}>
                  {tool.exposedName}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t.input} error={state.inputError}>
          {(p) => (
            <Textarea {...p} name="input" value={input} onChange={(e) => setInput(e.target.value)} autoComplete="off" spellCheck={false} rows={6} className={shared.schema} />
          )}
        </Field>
        {/* Each message carries its own role: a live region around them would announce them twice. */}
        <div className={shared.stack}>
          {result !== undefined &&
            (result.ok ? (
              // InlineAlert's role prop, not a DOM element that could be an <output>.
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
              <InlineAlert tone={result.isError ? "warn" : "success"} role="status">
                {fill(result.isError ? t.reportedError : t.ok, { duration: result.duration })}
              </InlineAlert>
            ) : (
              <InlineAlert tone="danger" role="alert">
                <code className={shared.path}>{result.code}</code> {result.codeText} {fill(t.failedAfter, { duration: result.duration })}
              </InlineAlert>
            ))}
          {result?.preview !== undefined && (
            <div className={shared.stack}>
              <span id={captionId} className={shared.legend}>
                {t.preview}
              </span>
              {/* Text only: React escapes it, and nothing here ever renders a result as HTML. */}
              {/* A scrollable region has to be reachable from the keyboard, and has to have a name. */}
              {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
              <section aria-labelledby={captionId} className={shared.preview} tabIndex={0}>
                <pre className={shared.code}>{result.preview === "" ? t.previewEmpty : result.preview}</pre>
              </section>
            </div>
          )}
        </div>
        <div>
          <SubmitButton variant="secondary" icon="send" pendingLabel={t.running}>
            {t.run}
          </SubmitButton>
        </div>
      </form>
    </Card>
  );
}
