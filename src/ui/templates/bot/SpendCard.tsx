import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import styles from "./spend.module.css";

/** none: no cap. near: 80 % of it or more. reached: the bot is blocked now (monthly cap or hourly ceiling). */
export type SpendState = "none" | "ok" | "near" | "reached";

const TONE = { none: "neutral", ok: "ok", near: "warn", reached: "danger" } as const;

export type SpendCardTexts = {
  title: string;
  states: Record<SpendState, string>;
  /** Under the figures, for the two states that ask for attention. */
  alerts: { near: string; reached: string };
  /** What no cap means: it is the default and the bot has no limit. */
  none: string;
  field: { label: string; help: string; placeholder: string };
  figures: { month: string; hour: string; cap: string; ceiling: string };
  /** Accessible name of the bar: month spend over the cap. */
  barLabel: string;
  /** "Estimate in USD credits, without fee or margin". */
  estimate: string;
  save: string;
  saving: string;
  remove: string;
};

export type SpendCardProps = {
  state: SpendState;
  /** What the field starts with: the stored cap, or what was typed when it was refused. Decimal text. */
  value: string;
  /** Preformatted amounts ("3,20 USD"); the cap and the ceiling are null without a cap. */
  figures: { month: string; hour: string; cap: string | null; ceiling: string | null };
  /** The month's spend over the cap, for the bar only (display, not money logic); null without a cap. */
  percent: { value: number; text: string } | null;
  /** "3 calls without a cost yet"; left out when none is pending. */
  pendingNote?: string;
  /** Saves the cap (field monthlyUsd). */
  save: FormAction;
  /** Removes the cap; the field is not read. */
  remove: FormAction;
  error?: string;
  formError?: string;
  /** Result of the last save or removal. */
  notice?: { tone: "success" | "danger"; text: string };
  texts: SpendCardTexts;
};

/** The Gasto card of a bot's Ajustes tab: monthly cap in USD credits, what was spent and how close the bot is. */
export function SpendCard({ state, value, figures, percent, pendingNote, save, remove, error, formError, notice, texts }: SpendCardProps) {
  const capped = state !== "none";
  return (
    <form action={save}>
      <Card
        title={texts.title}
        aside={<StatusPill tone={TONE[state]}>{texts.states[state]}</StatusPill>}
        footer={
          // Save comes first in the markup: pressing Enter in the field submits with the first submit button,
          // and that must never be the removal. The row is reversed to keep Remove on the left.
          <div className={styles.actions}>
            <SubmitButton pendingLabel={texts.saving}>{texts.save}</SubmitButton>
            {capped && (
              <Button type="submit" formAction={remove}>
                {texts.remove}
              </Button>
            )}
          </div>
        }
      >
        <div className={styles.body}>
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
          <dl className={styles.figures}>
            <div>
              <dt>{texts.figures.month}</dt>
              <dd>{figures.month}</dd>
            </div>
            <div>
              <dt>{texts.figures.hour}</dt>
              <dd>{figures.hour}</dd>
            </div>
            {figures.cap !== null && (
              <div>
                <dt>{texts.figures.cap}</dt>
                <dd>{figures.cap}</dd>
              </div>
            )}
            {figures.ceiling !== null && (
              <div>
                <dt>{texts.figures.ceiling}</dt>
                <dd>{figures.ceiling}</dd>
              </div>
            )}
          </dl>
          {percent !== null && (
            <div className={styles.meter}>
              <progress className={styles.bar} data-tone={state} value={percent.value} max={100} aria-label={texts.barLabel} />
              <span className={styles.percent}>{percent.text}</span>
            </div>
          )}
          {(state === "near" || state === "reached") && (
            <InlineAlert tone={state === "near" ? "warn" : "danger"}>{texts.alerts[state]}</InlineAlert>
          )}
          <Field label={texts.field.label} help={texts.field.help} error={error}>
            {(p) => (
              <Input {...p} name="monthlyUsd" inputMode="decimal" autoComplete="off" defaultValue={value} placeholder={texts.field.placeholder} />
            )}
          </Field>
          {state === "none" && <p className={styles.note}>{texts.none}</p>}
          <p className={styles.note}>
            {texts.estimate}
            {pendingNote !== undefined && ` ${pendingNote}`}
          </p>
        </div>
      </Card>
    </form>
  );
}
