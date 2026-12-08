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
      </Col>
    </Grid>
  );
}
