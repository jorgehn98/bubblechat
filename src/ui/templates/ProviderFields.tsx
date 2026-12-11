import { Field } from "../controls/Field";
import { Input } from "../controls/Input";
import { Select } from "../controls/Select";
import styles from "./provider-fields.module.css";

export type ProviderFieldsTexts = {
  label: string;
  help: string;
  /** The link to the providers of the saved model. */
  link: string;
  /** Said to screen readers after the link: it opens a new tab. */
  newTab: string;
  mode: { label: string; help: string; prefer: string; only: string };
};

/** As typed or as saved: an empty slug lets OpenRouter choose. */
export type ProviderFieldsValues = { slug: string; mode: "prefer" | "only" };

type ProviderFieldsProps = {
  /** The names the two fields post with; one form can hold several of these (embeddings and reranker). */
  names: { slug: string; mode: string };
  values: ProviderFieldsValues;
  /** The OpenRouter page of the saved model's providers, where the admin copies a slug; none while no model is saved. */
  providersUrl?: string;
  error?: string;
  texts: ProviderFieldsTexts;
};

/**
 * The optional OpenRouter provider of a model setting (MDL-D27): a slug typed as OpenRouter gives it, and whether it is
 * preferred or the only one allowed. The same pattern for every model of the panel: the bot's chat, its embeddings and
 * reranker, and the instance's analytics. Renders into the caller's stack of fields.
 */
export function ProviderFields({ names, values, providersUrl, error, texts: t }: ProviderFieldsProps) {
  return (
    <>
      <div className={styles.group}>
        <Field label={t.label} help={t.help} error={error}>
          {(p) => <Input {...p} name={names.slug} defaultValue={values.slug} className={styles.input} autoComplete="off" spellCheck={false} />}
        </Field>
        {providersUrl !== undefined && (
          <p className={styles.link}>
            <a href={providersUrl} target="_blank" rel="noopener noreferrer" className={styles.helpLink}>
              {t.link}
              <span className="bc-sr-only"> {t.newTab}</span>
            </a>
          </p>
        )}
      </div>
      <Field label={t.mode.label} help={t.mode.help}>
        {(p) => (
          <Select {...p} name={names.mode} defaultValue={values.mode}>
            <option value="prefer">{t.mode.prefer}</option>
            <option value="only">{t.mode.only}</option>
          </Select>
        )}
      </Field>
    </>
  );
}

/** What the two fields posted, as typed (to show again after a refusal) and as a core takes it: an empty slug is none. */
export function readProviderFields(formData: FormData, names: { slug: string; mode: string }): { values: ProviderFieldsValues; provider: string | null; providerOnly: boolean } {
  const slug = String(formData.get(names.slug) ?? "");
  // Anything but "only" is the safe default: the provider first, the others when it fails.
  const mode = formData.get(names.mode) === "only" ? "only" : "prefer";
  return { values: { slug, mode }, provider: slug.trim() === "" ? null : slug, providerOnly: mode === "only" };
}
