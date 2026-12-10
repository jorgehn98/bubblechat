import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Card } from "../../data/Card";
import { StatusPill } from "../../feedback/StatusPill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import styles from "./openrouter.module.css";

export type OpenRouterSource = "managed" | "manual" | "instance";
export type OpenRouterStatus = "pending" | "ready" | "failed" | "disabled";

const TONE = { pending: "warn", ready: "ok", failed: "danger", disabled: "neutral" } as const;

/** Id of the paste-key field: the finding links here when a retry is not possible. */
export const OPENROUTER_KEY_FIELD = "openrouter-key";

export type OpenRouterCardTexts = {
  title: string;
  labels: { source: string; workspace: string; key: string; status: string; error: string };
  source: Record<OpenRouterSource, string>;
  status: Record<OpenRouterStatus, string>;
  /** One sentence under the figures, by what the account is. */
  explain: {
    instance: string;
    /** An instance-key client while a management key is available. */
    instanceCanCreate: string;
    pending: string;
    readyManaged: string;
    readyManual: string;
    failed: string;
    /** The client is archived: restoring it switches the key back on. */
    disabled: string;
    /** The client is active and its key is off. */
    disabledActive: string;
    /** A disabled key that could not be switched back on. */
    enableFailed: string;
  };
  /** Starts the account of a client that has none. */
  create: string;
  creating: string;
  enable: string;
  enabling: string;
  workspace: { title: string; help: string; label: string; submit: string; submitting: string };
  key: { title: string; help: string; helpManaged: string; label: string; submit: string; submitting: string };
};

export type OpenRouterCardProps = {
  source: OpenRouterSource;
  /** null: the client has no account and uses the instance key. */
  status: OpenRouterStatus | null;
  /** Preformatted slug and id of the workspace. */
  workspace: string | null;
  /** The obfuscated label OpenRouter gives the key. The key itself never reaches a template. */
  keyLabel: string | null;
  /** The last error as a sentence, with the code it comes from. */
  error: { text: string; code: string } | null;
  /** Whether the app has a management key, that is, can create workspaces and keys. */
  managementAvailable: boolean;
  /** The client is not archived: a disabled key can be switched back on. */
  clientActive: boolean;
  actions: {
    /** Creates the account of a client that has none (the retry of a failed one lives in the finding). */
    create: FormAction;
    /** Switches a disabled key back on (the client is active). */
    enable: FormAction;
    /** Field workspaceId. */
    useWorkspace: FormAction;
    /** Field key. */
    pasteKey: FormAction;
  };
  /** Server-side errors by field. */
  errors?: { workspaceId?: string; key?: string };
  /** What was typed in the workspace field when it was refused. There is no such value for the key. */
  workspaceId?: string;
  /** Changes with every command: the two forms with a field mount again with what the result carries. */
  formKey?: number;
  texts: OpenRouterCardTexts;
};

function explanation(props: OpenRouterCardProps): string {
  const { explain } = props.texts;
  switch (props.status) {
    case null:
      return props.managementAvailable ? explain.instanceCanCreate : explain.instance;
    case "pending":
      return explain.pending;
    case "ready":
      return props.source === "manual" ? explain.readyManual : explain.readyManaged;
    case "failed":
      return explain.failed;
    case "disabled":
      if (props.error?.code === "enable_failed") return explain.enableFailed;
      return props.clientActive ? explain.disabledActive : explain.disabled;
  }
}

/** The OpenRouter card of a client's page: where its bots' calls are billed, its state and how to fix it. */
export function OpenRouterCard(props: OpenRouterCardProps) {
  const { source, status, workspace, keyLabel, error, managementAvailable, actions, errors = {}, workspaceId, formKey, clientActive, texts } = props;
  const canUseWorkspace = managementAvailable && (status === null || status === "pending" || status === "failed");
  const canCreate = managementAvailable && status === null;
  const canEnable = status === "disabled" && clientActive;
  const managedAndReady = source === "managed" && status === "ready";

  return (
    <Card title={texts.title} aside={status === null ? undefined : <StatusPill tone={TONE[status]}>{texts.status[status]}</StatusPill>}>
      <div className={styles.body}>
        <dl className={styles.facts}>
          <div>
            <dt>{texts.labels.source}</dt>
            <dd>{texts.source[source]}</dd>
          </div>
          {workspace !== null && (
            <div>
              <dt>{texts.labels.workspace}</dt>
              <dd className={styles.mono}>{workspace}</dd>
            </div>
          )}
          {keyLabel !== null && (
            <div>
              <dt>{texts.labels.key}</dt>
              <dd className={styles.mono}>{keyLabel}</dd>
            </div>
          )}
          {error !== null && (
            <div className={styles.wide}>
              <dt>{texts.labels.error}</dt>
              <dd>
                {error.text} <code className={styles.code}>{error.code}</code>
              </dd>
            </div>
          )}
        </dl>
        <p className={styles.note}>{explanation(props)}</p>
        {(canCreate || canEnable) && (
          <div className={styles.actions}>
            {canCreate && (
              <form action={actions.create}>
                <SubmitButton variant="secondary" pendingLabel={texts.creating}>
                  {texts.create}
                </SubmitButton>
              </form>
            )}
            {canEnable && (
              <form action={actions.enable}>
                <SubmitButton variant="secondary" pendingLabel={texts.enabling}>
                  {texts.enable}
                </SubmitButton>
              </form>
            )}
          </div>
        )}
        {canUseWorkspace && (
          <form key={`workspace-${formKey}`} action={actions.useWorkspace} className={styles.section}>
            <h3 className={styles.subtitle}>{texts.workspace.title}</h3>
            <Field label={texts.workspace.label} help={texts.workspace.help} error={errors.workspaceId}>
              {(p) => <Input {...p} name="workspaceId" autoComplete="off" spellCheck={false} defaultValue={workspaceId} />}
            </Field>
            <div className={styles.submit}>
              <SubmitButton variant="secondary" pendingLabel={texts.workspace.submitting}>
                {texts.workspace.submit}
              </SubmitButton>
            </div>
          </form>
        )}
        <form key={`key-${formKey}`} action={actions.pasteKey} className={styles.section}>
          <h3 className={styles.subtitle}>{texts.key.title}</h3>
          {/* Never given a value, not even after a refusal: a pasted key is not sent back to the browser. */}
          <Field label={texts.key.label} help={managedAndReady ? texts.key.helpManaged : texts.key.help} error={errors.key} id={OPENROUTER_KEY_FIELD}>
            {(p) => <Input {...p} type="password" name="key" autoComplete="off" spellCheck={false} />}
          </Field>
          <div className={styles.submit}>
            <SubmitButton variant="secondary" pendingLabel={texts.key.submitting}>
              {texts.key.submit}
            </SubmitButton>
          </div>
        </form>
      </div>
    </Card>
  );
}
