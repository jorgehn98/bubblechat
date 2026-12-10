import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Card } from "../../data/Card";
import { InlineAlert } from "../../feedback/InlineAlert";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import styles from "./spend.module.css";
import { pricingUsesDefault, type UnclosedMonth } from "./spend";

export type SpendPricingTexts = {
  title: string;
  /** Takes `{currency}`. */
  fee: string;
  margin: string;
  /** Under an empty field; takes `{value}`, the instance default. */
  usesDefault: string;
  /** Under a filled field; takes `{value}`. */
  ownValue: string;
  /** A change applies to the whole month until it closes. */
  note: string;
  /** The month before is still open, so a change reaches it too; both take `{month}`. */
  unclosed: string;
  unclosedUncovered: string;
  submit: string;
  submitting: string;
};

export type SpendPricingField = {
  /** What goes in the input: "" means the client uses the instance default. */
  value: string;
  /** The instance default, preformatted for the help ("100,00 €", "0 %"). */
  defaultLabel: string;
  error?: string;
};

type SpendPricingProps = {
  texts: SpendPricingTexts;
  /** The currency code of the fee, e.g. "EUR". */
  currency: string;
  fee: SpendPricingField;
  margin: SpendPricingField;
  unclosed?: UnclosedMonth | null;
  /** Fields monthlyFee and marginPct, each empty for the instance default. */
  action: FormAction;
};

function helpFor(texts: SpendPricingTexts, field: SpendPricingField): string {
  return fill(pricingUsesDefault(field.value) ? texts.usesDefault : texts.ownValue, { value: field.defaultLabel });
}

/** The client's own monthly fee and margin. Left empty, each one is the instance's. */
export function SpendPricing({ texts, currency, fee, margin, unclosed, action }: SpendPricingProps) {
  return (
    <form action={action}>
      <Card
        title={texts.title}
        footer={
          <SubmitButton variant="secondary" pendingLabel={texts.submitting}>
            {texts.submit}
          </SubmitButton>
        }
      >
        <div className={styles.stack}>
          {unclosed && <InlineAlert tone="warn">{fill(unclosed.uncovered ? texts.unclosedUncovered : texts.unclosed, { month: unclosed.month })}</InlineAlert>}
          <div className={styles.twoCols}>
            <Field label={fill(texts.fee, { currency })} help={helpFor(texts, fee)} error={fee.error}>
              {(p) => <Input {...p} name="monthlyFee" inputMode="decimal" autoComplete="off" defaultValue={fee.value} />}
            </Field>
            <Field label={texts.margin} help={helpFor(texts, margin)} error={margin.error}>
              {(p) => <Input {...p} name="marginPct" inputMode="decimal" autoComplete="off" defaultValue={margin.value} />}
            </Field>
          </div>
          <p className={styles.help}>{texts.note}</p>
        </div>
      </Card>
    </form>
  );
}
