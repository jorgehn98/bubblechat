import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Switch } from "../../controls/Switch";
import { Textarea } from "../../controls/Textarea";
import { InlineAlert } from "../../feedback/InlineAlert";
import { FallbackModels } from "./FallbackModels";
import type { FallbackModelsTexts } from "./FallbackModels";
import styles from "./bot.module.css";

export type AgentFieldsTexts = {
  prompt: { label: string; help: string };
  model: {
    label: string;
    help: string;
    /** The link to OpenRouter's list of models. */
    link: string;
    /** Said to screen readers after the link: it opens a new tab. */
    newTab: string;
  };
  fallback: FallbackModelsTexts;
  zdr: { label: string; description: string };
  /** The provider data policy, always shown. */
  policy: string;
};

export type AgentValues = { systemPrompt: string; model: string; fallbackModels: string[]; zdr: boolean };

type AgentFieldsProps = {
  /** Initial values; a new bot has none. */
  values?: Partial<AgentValues>;
  /** Where an admin looks up a model id; the panel keeps no list of them, they change every week. */
  modelsUrl: string;
  errors?: { systemPrompt?: string; model?: string; fallbackModels?: string };
  texts: AgentFieldsTexts;
};

/** Wraps the prompt variables in code, e.g. "Usa {{brand_name}}…". */
function withVariables(text: string) {
  return text.split(/(\{\{\w+\}\})/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}

/**
 * The agent's own fields, shared by the bot's Agente tab and the new-bot form:
 * systemPrompt, model (a text field for an OpenRouter id), fallbackModels[] and zdr. Renders into the caller's
 * `.fields` stack, so it adds no wrapper.
 */
export function AgentFields({ values = {}, modelsUrl, errors, texts }: AgentFieldsProps) {
  return (
    <>
      <Field
        label={texts.prompt.label}
        help={<span className={styles.help}>{withVariables(texts.prompt.help)}</span>}
        error={errors?.systemPrompt}
      >
        {(p) => <Textarea {...p} name="systemPrompt" required rows={10} defaultValue={values.systemPrompt} className={styles.prompt} />}
      </Field>
      <div className={styles.modelGroup}>
        <Field label={texts.model.label} help={texts.model.help} error={errors?.model}>
          {(p) => <Input {...p} name="model" required defaultValue={values.model} className={styles.modelInput} autoComplete="off" spellCheck={false} />}
        </Field>
        {/* Outside the Field's help, which an error replaces: the admin needs the list most when the id is wrong. A new tab on purpose: the admin copies an id from there and comes back to the form. */}
        <p className={styles.modelLink}>
          <a href={modelsUrl} target="_blank" rel="noopener noreferrer" className={styles.helpLink}>
            {texts.model.link}
            <span className="bc-sr-only"> {texts.model.newTab}</span>
          </a>
        </p>
      </div>
      <FallbackModels
        name="fallbackModels"
        defaultValue={values.fallbackModels ?? []}
        error={errors?.fallbackModels}
        texts={texts.fallback}
      />
      <Switch name="zdr" label={texts.zdr.label} description={texts.zdr.description} defaultChecked={values.zdr} />
      <InlineAlert tone="info">{texts.policy}</InlineAlert>
    </>
  );
}
