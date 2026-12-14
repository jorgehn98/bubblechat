import { Field } from "../../controls/Field";
import { Textarea } from "../../controls/Textarea";
import styles from "./bot.module.css";

export type AgentImagesTexts = { imageHosts: { label: string; help: string } };

/** As typed or as saved: one host per line; empty shows no pictures. */
export type AgentImagesValues = { imageHosts: string };

type AgentImagesProps = { values: AgentImagesValues; error?: string; texts: AgentImagesTexts };

/** The hosts whose pictures the widget loads in the bot's answers (BOT-D15). */
export function AgentImages({ values, error, texts }: AgentImagesProps) {
  return (
    <Field label={texts.imageHosts.label} help={texts.imageHosts.help} error={error}>
      {(p) => <Textarea {...p} name="imageHosts" rows={3} defaultValue={values.imageHosts} className={styles.modelInput} autoComplete="off" spellCheck={false} />}
    </Field>
  );
}