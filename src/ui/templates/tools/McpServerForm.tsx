"use client";

import { useActionState, useState } from "react";

import { Input } from "../../controls/Input";
import { Switch } from "../../controls/Switch";
import { Field } from "../../controls/Field";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { useAttempts } from "../attempts";
import { fill } from "../fill";
import { Headers } from "../leads/LeadFormEditor";
import { SubmitButton } from "../SubmitButton";
import type { McpServerFormAction, McpServerFormState, McpServerFormValues, McpServerTexts } from "./mcp-server";
import styles from "./tools.module.css";

type Notice = NonNullable<McpServerFormState["notice"]>;

type McpServerFormProps = {
  /** Its headers are already safe: a secret has its name only. */
  initial: McpServerFormValues;
  initialState?: McpServerFormState;
  /** A page-level result, shown when the form has none of its own. */
  notice?: Notice;
  savedUrl?: string;
  limits: { maxActive: string; timeoutMin: string; timeoutMax: string };
  texts: McpServerTexts;
  action: McpServerFormAction;
};

/** The scheme, host and port of a URL: what a saved secret is tied to. Null while it is not a URL. */
function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Whether two URLs are the same address, as the core stores it: the parsed form when both parse, the text if not. */
function sameUrl(a: string, b: string): boolean {
  try {
    return new URL(a.trim()).href === new URL(b.trim()).href;
  } catch {
    return a.trim() === b.trim();
  }
}

/** The client part of McpServerTemplate: rendered only through it, which makes the headers safe first. */
export function McpServerForm({ initial, initialState, notice, savedUrl, limits, texts: t, action }: McpServerFormProps) {
  const [state, save] = useActionState(action, initialState ?? {});
  // Every save result remounts the form from the state the action sends back: React resets a form once its
  // action ends, and a fresh mount renders what the state says.
  const [attempt] = useAttempts(state);

  return (
    <ServerFields
      key={attempt}
      initial={state.values ?? initial}
      // A save has rebuilt the form from the stored server: its URL is the stored one. A refusal stored nothing.
      savedUrl={state.values !== undefined && state.errors === undefined ? state.values.url : savedUrl}
      errors={state.errors}
      notice={state.notice ?? notice}
      limits={limits}
      texts={t}
      action={save}
    />
  );
}

function ServerFields({
  initial,
  savedUrl,
  errors,
  notice,
  limits,
  texts: t,
  action,
}: {
  initial: McpServerFormValues;
  savedUrl?: string;
  errors?: Partial<Record<string, string>>;
  notice?: Notice;
  limits: McpServerFormProps["limits"];
  texts: McpServerTexts;
  action: (formData: FormData) => void;
}) {
  const [url, setUrl] = useState(initial.url);
  // The origin the secrets were saved for: a different one drops them on save, and the admin is told before.
  const [savedOrigin] = useState(() => originOf(savedUrl ?? initial.url));
  const hasSecrets = initial.headers.some((h) => h.secret && h.pending !== true);
  const origin = originOf(url);
  const moved = hasSecrets && savedOrigin !== null && origin !== null && origin !== savedOrigin;
  // Any change to the address of a saved server empties its tool list on save.
  const changed = savedUrl !== undefined && !sameUrl(url, savedUrl);

  return (
    // noValidate: the panel words its own refusals (es/en), not the browser's bubbles.
    <form action={action} noValidate>
      <Card
        title={t.server.title}
        aside={t.server.meta}
        footer={
          <>
            <span />
            <SubmitButton pendingLabel={t.saving}>{t.save}</SubmitButton>
          </>
        }
      >
        <div className={styles.stack}>
          {notice && (
            // InlineAlert's role prop, not a DOM element that could be an <output>.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            <InlineAlert tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
              {notice.text}
            </InlineAlert>
          )}
          <Field label={t.server.url} help={t.server.urlHelp} error={errors?.url}>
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
          <Field label={t.server.prefix} help={t.server.prefixHelp} error={errors?.prefix}>
            {(p) => (
              <Input
                {...p}
                name="prefix"
                defaultValue={initial.prefix}
                maxLength={12}
                autoComplete="off"
                spellCheck={false}
                className={`${styles.mono} ${styles.prefix}`}
              />
            )}
          </Field>
          <Field label={t.server.timeout} help={fill(t.server.timeoutHelp, { min: limits.timeoutMin, max: limits.timeoutMax })} error={errors?.timeoutSeconds}>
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
          {changed && (
            // InlineAlert's role prop, not a DOM element that could be an <output>.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            <InlineAlert tone="warn" role="status">
              {t.server.urlChanged}
            </InlineAlert>
          )}
          {moved && (
            // InlineAlert's role prop, not a DOM element that could be an <output>.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            <InlineAlert tone="warn" role="status">
              {t.server.reentry}
            </InlineAlert>
          )}
          <Headers initial={initial.headers} errors={errors} texts={t.headers} prefix="headers" />
          <div>
            <Switch name="enabled" label={t.server.enabled} description={fill(t.server.enabledHelp, { max: limits.maxActive })} defaultChecked={initial.enabled} />
            {errors?.enabled !== undefined && (
              <InlineAlert tone="danger" role="alert">
                {errors.enabled}
              </InlineAlert>
            )}
          </div>
        </div>
      </Card>
    </form>
  );
}
