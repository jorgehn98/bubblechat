"use client";

import { useId, useState } from "react";

import { Checkbox } from "../../controls/Checkbox";
import { Card } from "../../data/Card";
import { StatusSlot } from "../../feedback/StatusSlot";
import { useAttempts } from "../attempts";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import styles from "./feedback.module.css";

export type FeedbackCardTexts = {
  title: string;
  meta?: string;
  note: string;
  label: string;
  help: string;
  save: string;
  saving: string;
};

/** What the last save said: after a refusal, the attempted value is shown again with the error. */
export type FeedbackResult = {
  enabled?: boolean;
  notice?: { tone: "success" | "danger"; text: string };
};

export type FeedbackCardProps = {
  /** The stored value. */
  enabled: boolean;
  /** Field: `enabled` (a checkbox; absent means off). */
  action: FormAction;
  result: FeedbackResult;
  texts: FeedbackCardTexts;
};

/** The Ajustes tab's response-feedback card: whether the widget offers thumbs up/down under each assistant answer. */
export function FeedbackCard({ enabled, action, result, texts }: FeedbackCardProps) {
  const source = result.enabled ?? enabled;
  const [checked, setChecked] = useState(source);
  const [shownFrom, setShownFrom] = useState(source);
  if (source !== shownFrom) {
    setShownFrom(source);
    setChecked(source);
  }
  const [attempt] = useAttempts(result);
  const noteId = useId();

  return (
    <Card title={texts.title} aside={texts.meta}>
      <form key={attempt} action={action} className={styles.form}>
        <p className={styles.note} id={noteId}>
          {texts.note}
        </p>
        <Checkbox name="enabled" label={texts.label} description={texts.help} checked={checked} onChange={(event) => setChecked(event.currentTarget.checked)} aria-describedby={noteId} />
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
