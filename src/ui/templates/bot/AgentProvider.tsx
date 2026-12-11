import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import styles from "./bot.module.css";

export type AgentProviderTexts = {
  provider: {
    label: string;
    help: string;
    /** The link to the providers of the saved model. */
    link: string;
    /** Said to screen readers after the link: it opens a new tab. */
    newTab: string;
    mode: { label: string; help: string; prefer: string; only: string };
  };
};

/** As typed or as saved: an empty provider lets OpenRouter choose. */
export type AgentProviderValues = { provider: string; providerMode: "prefer" | "only" };

type AgentProviderProps = {
  values: AgentProviderValues;
  /** The OpenRouter page of the saved model's providers, where the admin copies a slug. */
  providersUrl: string;
  error?: string;
  texts: AgentProviderTexts;
};

/**
 * The optional OpenRouter provider of the bot's models (BOT-D13): a slug typed as OpenRouter gives it, and whether it is
 * preferred or the only one allowed. Renders into the caller's `.fields` stack.
 */
export function AgentProvider({ values, providersUrl, error, texts }: AgentProviderProps) {
  const t = texts.provider;
  return (
    <>
      <div className={styles.modelGroup}>
        <Field label={t.label} help={t.help} error={error}>
          {(p) => <Input {...p} name="provider" defaultValue={values.provider} className={styles.modelInput} autoComplete="off" spellCheck={false} />}
        </Field>
        <p className={styles.modelLink}>
          <a href={providersUrl} target="_blank" rel="noopener noreferrer" className={styles.helpLink}>
            {t.link}
            <span className="bc-sr-only"> {t.newTab}</span>
          </a>
        </p>
      </div>
      <Field label={t.mode.label} help={t.mode.help}>
        {(p) => (
          <Select {...p} name="providerMode" defaultValue={values.providerMode}>
            <option value="prefer">{t.mode.prefer}</option>
            <option value="only">{t.mode.only}</option>
          </Select>
        )}
      </Field>
    </>
  );
}