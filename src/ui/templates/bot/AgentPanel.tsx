import Link from "next/link";

import { Field } from "../../controls/Field";
import { Select } from "../../controls/Select";
import { Switch } from "../../controls/Switch";
import { Textarea } from "../../controls/Textarea";
import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { Col, Grid } from "../../layout/Grid";
import type { FormAction } from "../form-action";
import type { BotStatus } from "../bots/BotsListTemplate";
import { SubmitButton } from "../SubmitButton";
import { FallbackModels } from "./FallbackModels";
import type { FallbackModelsTexts } from "./FallbackModels";
import styles from "./bot.module.css";

/** The built-in tools the agent gets from each core (stage-02 §5). */
export type BuiltinToolKey = "knowledge" | "catalogue" | "leads";

/**
 * active: offered to the model. off: switched off for this bot. empty:
 * switched on but with nothing to use yet (no ready document, no row).
 */
export type BuiltinToolState = "active" | "off" | "empty";

export type BuiltinTool = {
  key: BuiltinToolKey;
  state: BuiltinToolState;
  /** One preformatted line, e.g. "4 documentos listos" or "Ningún documento listo todavía". */
  reason: string;
  /** The screen where it is switched on and filled. */
  href: string;
};

export type BuiltinToolsTexts = {
  title: string;
  meta?: string;
  names: Record<BuiltinToolKey, string>;
  states: Record<BuiltinToolState, string>;
};

const TOOL_TONE = { active: "ok", off: "neutral", empty: "warn" } as const;

export type AgentPanelTexts = {
  title: string;
  meta?: string;
  prompt: { label: string; help: string };
  model: { label: string; help?: string };
  fallback: FallbackModelsTexts;
  zdr: { label: string; description: string };
  /** The provider data policy, always shown. */
  policy: string;
  save: string;
  saving: string;
  state: {
    title: string;
    active: string;
    paused: string;
    pause: string;
    pauseTitle: string;
    pauseDescription: string;
    pauseConfirm: string;
    cancel: string;
    resume: string;
  };
  status: Record<BotStatus, string>;
  tools: BuiltinToolsTexts;
};

export type AgentPanelProps = {
  values: { systemPrompt: string; model: string; fallbackModels: string[]; zdr: boolean };
  models: Array<{ id: string; label: string }>;
  status: BotStatus;
  /** Saves prompt, model, fallbacks and ZDR (fields systemPrompt, model, fallbackModels[], zdr). */
  action: FormAction;
  pauseAction: FormAction;
  resumeAction: FormAction;
  /** Server-side errors by field name. */
  errors?: { systemPrompt?: string; model?: string };
  /** A failure that is not about one field. */
  formError?: string;
  /** Result of the last save, pause or resume. */
  notice?: { tone: "success" | "danger"; text: string };
  /** The built-in tools summary, in the side column. */
  tools?: BuiltinTool[];
  texts: AgentPanelTexts;
};

/** Wraps the prompt variables in code, e.g. "Usa {{brand_name}}…". */
function withVariables(text: string) {
  return text.split(/(\{\{\w+\}\})/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}

/** The Agente tab: prompt, models and data policy; the status lives beside it. */
export function AgentPanel({
  values,
  models,
  status,
  action,
  pauseAction,
  resumeAction,
  errors,
  formError,
  notice,
  tools,
  texts,
}: AgentPanelProps) {
  const s = texts.state;
  return (
    <Grid>
      <Col>
        <form action={action} className={styles.form}>
          <Card
            title={texts.title}
            aside={texts.meta}
            footer={
              <>
                <span />
                <SubmitButton pendingLabel={texts.saving}>{texts.save}</SubmitButton>
              </>
            }
          >
            <div className={styles.fields}>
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
              <Field
                label={texts.prompt.label}
                help={<span className={styles.help}>{withVariables(texts.prompt.help)}</span>}
                error={errors?.systemPrompt}
              >
                {(p) => (
                  <Textarea {...p} name="systemPrompt" rows={10} defaultValue={values.systemPrompt} className={styles.prompt} />
                )}
              </Field>
              <Field label={texts.model.label} help={texts.model.help} error={errors?.model}>
                {(p) => (
                  <Select {...p} name="model" defaultValue={values.model}>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <FallbackModels name="fallbackModels" options={models} defaultValue={values.fallbackModels} texts={texts.fallback} />
              <Switch name="zdr" label={texts.zdr.label} description={texts.zdr.description} defaultChecked={values.zdr} />
              <InlineAlert tone="info">{texts.policy}</InlineAlert>
            </div>
          </Card>
        </form>
      </Col>
      <Col>
        <Card
          title={s.title}
          aside={<StatusPill tone={status === "active" ? "ok" : "neutral"}>{texts.status[status]}</StatusPill>}
        >
          <div className={styles.state}>
            <p>{status === "active" ? s.active : s.paused}</p>
            {status === "active" ? (
              <ConfirmDialog
                trigger={{ label: s.pause }}
                title={s.pauseTitle}
                description={s.pauseDescription}
                confirmLabel={s.pauseConfirm}
                cancelLabel={s.cancel}
                action={pauseAction}
              />
            ) : (
              <form action={resumeAction}>
                <Button type="submit">{s.resume}</Button>
              </form>
            )}
          </div>
        </Card>
        {tools !== undefined && tools.length > 0 && (
          <Card title={texts.tools.title} aside={texts.tools.meta} flush>
            <ul className={styles.tools}>
              {tools.map((tool) => (
                <li key={tool.key}>
                  <span className={styles.toolHead}>
                    <Link href={tool.href} className={styles.link}>
                      {texts.tools.names[tool.key]}
                    </Link>
                    <StatusPill tone={TOOL_TONE[tool.state]}>{texts.tools.states[tool.state]}</StatusPill>
                  </span>
                  <span className={styles.reason}>{tool.reason}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </Col>
    </Grid>
  );
}
