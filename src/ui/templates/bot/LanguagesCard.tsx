"use client";

import { useId, useState } from "react";

import { Checkbox } from "../../controls/Checkbox";
import { Field } from "../../controls/Field";
import { Select } from "../../controls/Select";
import { Card } from "../../data/Card";
import { StatusSlot } from "../../feedback/StatusSlot";
import { Icon } from "../../icons/Icon";
import { useAttempts } from "../attempts";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import styles from "./languages.module.css";

export type LanguagesCardTexts = {
  title: string;
  meta?: string;
  /** How the widget picks the language, and that a new language starts with the default texts. */
  note: string;
  legend: string;
  default: { label: string; help: string; choose: string };
  save: string;
  saving: string;
};

export type LanguagesChoice = { languages: string[]; defaultLanguage: string };

/** What the last save said: after a refusal, what was sent (shown again) and the error of each field. */
export type LanguagesResult = {
  typed?: LanguagesChoice;
  errors?: Partial<Record<keyof LanguagesChoice, string>>;
  notice?: { tone: "success" | "danger"; text: string };
};

export type LanguagesCardProps = {
  /** Every language of the catalogue, in its order, named in the panel's language. */
  catalogue: Array<{ code: string; label: string }>;
  /** The stored choice. */
  values: LanguagesChoice;
  /** Fields: `languages` (one per ticked language) and `defaultLanguage`. */
  action: FormAction;
  result: LanguagesResult;
  texts: LanguagesCardTexts;
};

/**
 * The Ajustes tab's languages card: which languages the bot's widget offers (one box per language of the catalogue)
 * and which is the default, chosen among the ticked ones. Unticking the default leaves the choice empty, and the
 * browser will not send the form until another is chosen.
 */
export function LanguagesCard({ catalogue, values, action, result, texts }: LanguagesCardProps) {
  // What is shown follows what was sent after a refusal, and the stored choice otherwise (a save re-renders with it).
  const source = result.typed ?? values;
  // Compared by content: saving another card of the tab brings the same stored choice in a new object, and what is
  // ticked here and not saved yet must stay.
  const key = JSON.stringify([source.languages, source.defaultLanguage]);
  const [choice, setChoice] = useState(source);
  const [shownFrom, setShownFrom] = useState(key);
  if (key !== shownFrom) {
    setShownFrom(key);
    setChoice(source);
  }
  const ticked = catalogue.filter(({ code }) => choice.languages.includes(code));
  const defaultTicked = choice.languages.includes(choice.defaultLanguage);

  const toggle = (code: string, on: boolean) =>
    setChoice((current) => ({
      languages: on ? [...current.languages, code] : current.languages.filter((language) => language !== code),
      // The default must stay among the ticked ones: unticking it clears it.
      defaultLanguage: !on && current.defaultLanguage === code ? "" : current.defaultLanguage,
    }));

  const errors = result.errors ?? {};
  const languagesErrorId = useId();
  // React resets a form once its action ends, which unticks controlled boxes behind its back: a fresh mount after
  // each result draws them from the state again.
  const [attempt] = useAttempts(result);

  return (
    <Card title={texts.title} aside={texts.meta}>
      <form key={attempt} action={action} className={styles.form}>
        <p className={styles.note}>{texts.note}</p>
        <fieldset
          className={styles.group}
          aria-invalid={errors.languages === undefined ? undefined : true}
          aria-describedby={errors.languages === undefined ? undefined : languagesErrorId}
        >
          <legend className={styles.legend}>
            {texts.legend}
          </legend>
          <div className={styles.checks}>
            {catalogue.map(({ code, label }) => (
              <Checkbox
                key={code}
                name="languages"
                value={code}
                label={label}
                checked={choice.languages.includes(code)}
                onChange={(event) => toggle(code, event.currentTarget.checked)}
              />
            ))}
          </div>
          {errors.languages !== undefined && (
            <p id={languagesErrorId} className={styles.error}>
              <Icon name="alert" size="sm" />
              <span>{errors.languages}</span>
            </p>
          )}
        </fieldset>
        <Field className={styles.field} label={texts.default.label} help={texts.default.help} error={errors.defaultLanguage}>
          {(p) => (
            <Select
              {...p}
              name="defaultLanguage"
              required
              value={defaultTicked ? choice.defaultLanguage : ""}
              onChange={(event) => {
                const defaultLanguage = event.currentTarget.value;
                setChoice((current) => ({ ...current, defaultLanguage }));
              }}
            >
              {!defaultTicked && (
                <option value="" disabled>
                  {texts.default.choose}
                </option>
              )}
              {ticked.map(({ code, label }) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div>
          <SubmitButton variant="secondary" pendingLabel={texts.saving}>
            {texts.save}
          </SubmitButton>
        </div>
        <StatusSlot tone={result.notice?.tone}>{result.notice?.text}</StatusSlot>
      </form>
    </Card>
  );
}