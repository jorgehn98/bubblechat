import { Field } from "../../controls/Field";
import { Select } from "../../controls/Select";
import { Switch } from "../../controls/Switch";
import { Textarea } from "../../controls/Textarea";
import { InlineAlert } from "../../feedback/InlineAlert";
import { FallbackModels } from "./FallbackModels";
import type { FallbackModelsTexts } from "./FallbackModels";
import styles from "./bot.module.css";

export type AgentFieldsTexts = {
  prompt: { label: string; help: string };
  model: { label: string; help?: string };
  fallback: FallbackModelsTexts;
  zdr: { label: string; description: string };
  /** The provider data policy, always shown. */
  policy: string;
};

export type AgentValues = { systemPrompt: string; model: string; fallbackModels: string[]; zdr: boolean };

type AgentFieldsProps = {
  /** Initial values; a new bot has none (the first model is selected). */
  values?: Partial<AgentValues>;
  models: Array<{ id: string; label: string }>;
  errors?: { systemPrompt?: string; model?: string; fallbackModels?: string };
  texts: AgentFieldsTexts;
};

/** Wraps the prompt variables in code, e.g. "Usa {{brand_name}}…". */
function withVariables(text: string) {
  return text.split(/(\{\{\w+\}\})/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}

/**
 * The agent's own fields, shared by the bot's Agente tab and the new-bot form:
 * systemPrompt, model, fallbackModels[] and zdr. Renders into the caller's
 * `.fields` stack, so it adds no wrapper.
 */
export function AgentFields({ values = {}, models, errors, texts }: AgentFieldsProps) {
  return (
    <>
      <Field
        label={texts.prompt.label}
        help={<span className={styles.help}>{withVariables(texts.prompt.help)}</span>}
        error={errors?.systemPrompt}
      >
        {(p) => <Textarea {...p} name="systemPrompt" rows={10} defaultValue={values.systemPrompt} className={styles.prompt} />}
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
      <FallbackModels
        name="fallbackModels"
        options={models}
        defaultValue={values.fallbackModels ?? []}
        error={errors?.fallbackModels}
        texts={texts.fallback}
      />
      <Switch name="zdr" label={texts.zdr.label} description={texts.zdr.description} defaultChecked={values.zdr} />
      <InlineAlert tone="info">{texts.policy}</InlineAlert>
    </>
  );
}
