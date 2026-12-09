"use client";

import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "../../controls/Button";
import { IconButton } from "../../controls/IconButton";
import { Select } from "../../controls/Select";
import { Icon } from "../../icons/Icon";
import styles from "./bot.module.css";

export type FallbackModelsTexts = {
  label: string;
  help: string;
  /** Label of the select that picks the next one. */
  pick: string;
  add: string;
  /** Prefix of each remove button's name, e.g. "Quitar" → "Quitar openai/gpt-5.5-mini". */
  remove: string;
  empty: string;
};

type FallbackModelsProps = {
  /** Submitted as one hidden field per model, in order. */
  name: string;
  options: Array<{ id: string; label: string }>;
  defaultValue: string[];
  /** Server-side error for the whole list; say how to fix it. */
  error?: string;
  texts: FallbackModelsTexts;
};

/** Ordered list of fallback models with add and remove. */
export function FallbackModels({ name, options, defaultValue, error, texts }: FallbackModelsProps) {
  const [list, setList] = useState(defaultValue);
  const available = options.filter((o) => !list.includes(o.id));
  const [pick, setPick] = useState("");
  const chosen = available.some((o) => o.id === pick) ? pick : (available[0]?.id ?? "");
  const labelId = useId();
  const helpId = useId();
  const pickId = useId();
  const errorId = useId();
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const pickRef = useRef<HTMLSelectElement>(null);

  // Keyboard users keep their place: focus goes to the next model's remove
  // button, or to the picker when the removed one was the last.
  const remove = (id: string) => {
    const next = list[list.indexOf(id) + 1];
    flushSync(() => setList(list.filter((m) => m !== id)));
    (next === undefined ? pickRef.current : removeButtons.current.get(next))?.focus();
  };

  return (
    <div className={styles.fallback}>
      <p id={labelId} className={styles.label}>
        {texts.label}
      </p>
      <p id={helpId} className={styles.helpText}>
        {texts.help}
      </p>
      {list.length === 0 ? (
        <p className={styles.helpText}>{texts.empty}</p>
      ) : (
        <ol
          className={styles.models}
          aria-labelledby={labelId}
          aria-describedby={error === undefined ? helpId : `${helpId} ${errorId}`}
        >
          {list.map((id, i) => (
            <li key={id}>
              <span className={styles.order} aria-hidden="true">
                {i + 1}
              </span>
              <span className={styles.modelId}>{id}</span>
              <input type="hidden" name={name} value={id} />
              <IconButton
                ref={(node) => {
                  if (node) removeButtons.current.set(id, node);
                  else removeButtons.current.delete(id);
                }}
                icon="x"
                iconSize="sm"
                label={`${texts.remove} ${id}`}
                onClick={() => remove(id)}
              />
            </li>
          ))}
        </ol>
      )}
      {available.length > 0 && (
        <div className={styles.addRow}>
          <label htmlFor={pickId} className="bc-sr-only">
            {texts.pick}
          </label>
          <Select ref={pickRef} id={pickId} value={chosen} onChange={(e) => setPick(e.target.value)}>
            {available.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </Select>
          <Button size="sm" icon="plus" onClick={() => chosen && setList([...list, chosen])}>
            {texts.add}
          </Button>
        </div>
      )}
      {error !== undefined && (
        <p id={errorId} role="alert" className={styles.error}>
          <Icon name="alert" size="sm" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
