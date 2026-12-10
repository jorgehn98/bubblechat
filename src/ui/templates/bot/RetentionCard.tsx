"use client";

import { useState } from "react";

import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusSlot } from "../../feedback/StatusSlot";
import type { FormAction } from "../form-action";
import { Hidden } from "../Hidden";
import { SubmitButton } from "../SubmitButton";
import styles from "./retention.module.css";

export type RetentionKind = "conversations" | "contacts";

export type RetentionCardTexts = {
  title: string;
  meta?: string;
  /** When the purge runs and what it counts from. */
  note: string;
  kinds: Record<RetentionKind, { label: string; help: string }>;
  save: string;
  saving: string;
  confirmSave: string;
  confirmCancel: string;
  /** While the question is being dropped. */
  confirmCancelling: string;
};

/** What the last action said about one of the two periods; the other keeps its stored value and says nothing. */
export type RetentionResult = {
  kind?: RetentionKind;
  /** What was typed, to show it again after a refusal or a question. */
  typed?: string;
  error?: string;
  notice?: { tone: "success" | "danger"; text: string };
  /** Lowering a period asks first when it would delete something: the sentence names the number of rows the next purge would delete. */
  confirm?: { months: number; text: string };
};

export type RetentionCardProps = {
  /** The stored periods, in months. */
  values: Record<RetentionKind, number>;
  /**
   * Fields: kind, months; confirming adds `confirmed` (the months asked about) and cancelling posts
   * `intent=cancel`. Both periods go through the one action.
   */
  action: FormAction;
  result: RetentionResult;
  texts: RetentionCardTexts;
};

/**
 * The Ajustes tab's retention card: how long conversations and contacts are kept, in months. Each
 * period saves on its own; lowering one that would delete something asks first, with the number the next daily purge would delete.
 */
export function RetentionCard({ values, action, result, texts }: RetentionCardProps) {
  // Dropping a question answers with no period: remember which one it was about.
  const [last, setLast] = useState(result.kind);
  if (result.kind !== undefined && result.kind !== last) setLast(result.kind);

  return (
    <Card title={texts.title} aside={texts.meta}>
      <div className={styles.blocks}>
        <p className={styles.note}>{texts.note}</p>
        {(["conversations", "contacts"] as const).map((kind) => {
          const mine = result.kind === kind ? result : {};
          return (
            <div key={kind} className={styles.block}>
              <form action={action} className={styles.row}>
                <Hidden values={{ kind }} />
                <Field className={styles.field} label={texts.kinds[kind].label} help={texts.kinds[kind].help} error={mine.error}>
                  {(p) => (
                    <Input
                      {...p}
                      type="number"
                      name="months"
                      min={1}
                      max={120}
                      step={1}
                      inputMode="numeric"
                      required
                      defaultValue={mine.typed ?? values[kind]}
                      // Where the focus goes after a result with no message (the question was dropped).
                      data-focus-fallback={last === kind ? "" : undefined}
                      className={styles.months}
                    />
                  )}
                </Field>
                <SubmitButton variant="secondary" pendingLabel={texts.saving}>
                  {texts.save}
                  {/* Two periods, two buttons: each says which one it saves. */}
                  <span className="bc-sr-only"> {texts.kinds[kind].label}</span>
                </SubmitButton>
              </form>
              <StatusSlot tone={mine.notice?.tone}>{mine.notice?.text}</StatusSlot>
              {mine.confirm && (
                <>
                  <InlineAlert tone="warn" role="alert">
                    {mine.confirm.text}
                  </InlineAlert>
                  <div className={styles.confirm}>
                    <form action={action}>
                      <Hidden values={{ kind, months: String(mine.confirm.months), confirmed: String(mine.confirm.months) }} />
                      <SubmitButton variant="danger" size="sm" pendingLabel={texts.saving}>
                        {texts.confirmSave}
                      </SubmitButton>
                    </form>
                    <form action={action}>
                      <Hidden values={{ kind, intent: "cancel" }} />
                      <SubmitButton variant="secondary" size="sm" pendingLabel={texts.confirmCancelling}>
                        {texts.confirmCancel}
                      </SubmitButton>
                    </form>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
