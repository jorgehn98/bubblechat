import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import type { FormAction } from "../form-action";
import { ProviderFields, type ProviderFieldsTexts } from "../ProviderFields";
import { SubmitButton } from "../SubmitButton";
import { SettingsFrame } from "./SettingsFrame";
import type { SettingsFrameTexts, SettingsHrefs } from "./SettingsFrame";
import styles from "./settings.module.css";

export type AnalyticsSettingsTexts = {
  frame: SettingsFrameTexts;
  title: string;
  status: { on: string; off: string };
  /** Under the title, by state. */
  explain: { on: string; off: string };
  model: {
    label: string;
    help: string;
    /** The link to OpenRouter's list of models. */
    link: string;
    /** Said to screen readers after the link: it opens a new tab. */
    newTab: string;
  };
  idle: { label: string; help: string };
  provider: ProviderFieldsTexts;
  cost: string;
  submit: string;
  submitting: string;
};

export type AnalyticsSettingsTemplateProps = {
  texts: AnalyticsSettingsTexts;
  hrefs: SettingsHrefs;
  /** Empty model: analytics is off. Empty provider: OpenRouter chooses. */
  values: { model: string; idleMinutes: string; provider: string; providerMode: "prefer" | "only" };
  /** Whether the saved settings have analytics on; without it, whether `values` has a model. Needed when `values` is a refused entry. */
  on?: boolean;
  errors?: { model?: string; idleMinutes?: string; provider?: string };
  /** Where the admin looks up a model id; the panel keeps no list of them. */
  modelsUrl: string;
  /** The OpenRouter page of the saved model's providers; none while analytics is off. */
  providersUrl?: string;
  /** Fields model, idleMinutes, provider and providerMode. */
  action: FormAction;
  notice?: { tone: "success" | "danger"; text: string };
  /** Changes with every result: the form's fields are uncontrolled and mount again with what it carries. */
  formKey?: number;
};

/** Ajustes · Analítica: the model that analyses idle conversations (empty = off) and how long a conversation is idle. */
export function AnalyticsSettingsTemplate({ texts, hrefs, values, on = values.model.trim() !== "", errors = {}, modelsUrl, providersUrl, action, notice, formKey }: AnalyticsSettingsTemplateProps) {
  return (
    <SettingsFrame texts={texts.frame} current="analytics" hrefs={hrefs} notice={notice}>
      <form key={formKey} action={action}>
        <Card
          title={texts.title}
          aside={<StatusPill tone={on ? "ok" : "neutral"}>{on ? texts.status.on : texts.status.off}</StatusPill>}
          footer={<SubmitButton pendingLabel={texts.submitting}>{texts.submit}</SubmitButton>}
        >
          <div className={styles.stack}>
            <p className={styles.note}>{on ? texts.explain.on : texts.explain.off}</p>
            <div className={styles.modelGroup}>
              <Field label={texts.model.label} help={texts.model.help} error={errors.model}>
                {(p) => <Input {...p} name="model" defaultValue={values.model} className={styles.modelInput} autoComplete="off" spellCheck={false} />}
              </Field>
              {/* Outside the Field's help, which an error replaces: the admin needs the list most when the id is wrong. A new tab on purpose: the admin copies an id from there and comes back. */}
              <p className={styles.modelLink}>
                <a href={modelsUrl} target="_blank" rel="noopener noreferrer" className={styles.helpLink}>
                  {texts.model.link}
                  <span className="bc-sr-only"> {texts.model.newTab}</span>
                </a>
              </p>
            </div>
            <div className={styles.fields}>
              <ProviderFields
                names={{ slug: "provider", mode: "providerMode" }}
                values={{ slug: values.provider, mode: values.providerMode }}
                providersUrl={providersUrl}
                error={errors.provider}
                texts={texts.provider}
              />
              <Field label={texts.idle.label} help={texts.idle.help} error={errors.idleMinutes}>
                {(p) => <Input {...p} name="idleMinutes" type="number" inputMode="numeric" min={10} max={240} step={1} defaultValue={values.idleMinutes} />}
              </Field>
            </div>
            <InlineAlert tone="info">{texts.cost}</InlineAlert>
          </div>
        </Card>
      </form>
    </SettingsFrame>
  );
}
