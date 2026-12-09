import { Fragment, useId } from "react";

import { Input } from "../../controls/Input";
import { Icon } from "../../icons/Icon";
import styles from "./bot.module.css";

export type FallbackModelsTexts = {
  label: string;
  help: string;
  /** Accessible name of each input, followed by its position: "Respaldo" → "Respaldo 2". */
  slot: string;
};

// OpenRouter takes at most three fallback models per request (MAX_FALLBACK_MODELS in the bots core).
const SLOTS = 3;

type FallbackModelsProps = {
  /** One input per slot, in order; the ones left empty are not models. */
  name: string;
  defaultValue: string[];
  /** Server-side error for the whole list; say how to fix it. */
  error?: string;
  texts: FallbackModelsTexts;
};

/** The fallback models, in the order they are tried: one text input for each, filled with an OpenRouter id. */
export function FallbackModels({ name, defaultValue, error, texts }: FallbackModelsProps) {
  const helpId = useId();
  const errorId = useId();
  const slots = Array.from({ length: Math.max(SLOTS, defaultValue.length) }, (_, i) => i);

  return (
    <fieldset aria-describedby={error === undefined ? helpId : `${helpId} ${errorId}`} className={styles.fallback}>
      <legend className={styles.label}>{texts.label}</legend>
      <p id={helpId} className={styles.helpText}>
        {texts.help}
      </p>
      {slots.map((i) => (
        <Fragment key={i}>
          <label htmlFor={`${helpId}-${i}`} className="bc-sr-only">
            {texts.slot} {i + 1}
          </label>
          <Input
            id={`${helpId}-${i}`}
            name={name}
            defaultValue={defaultValue[i] ?? ""}
            className={styles.modelInput}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error === undefined ? undefined : true}
          />
        </Fragment>
      ))}
      {error !== undefined && (
        <p id={errorId} role="alert" className={styles.error}>
          <Icon name="alert" size="sm" />
          <span>{error}</span>
        </p>
      )}
    </fieldset>
  );
}
