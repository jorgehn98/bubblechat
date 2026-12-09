import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { Card } from "../../data/Card";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import { SettingsFrame } from "./SettingsFrame";
import type { SettingsFrameTexts, SettingsSection } from "./SettingsFrame";
import styles from "./settings.module.css";

export type BillingSettingsTexts = {
  frame: SettingsFrameTexts;
  form: {
    title: string;
    currency: { label: string; /** Changing it does not convert the fees. */ warning: string };
    openrouterFee: { label: string; help: string };
    /** `label` takes `{currency}`. */
    defaultFee: { label: string; help: string };
    defaultMargin: { label: string; help: string };
    taxes: { label: string; excluded: string; included: string; help: string };
    submit: string;
    submitting: string;
  };
  fx: {
    title: string;
    /** Takes `{rate}`, e.g. "1,0832". */
    rate: string;
    /** Takes `{date}`. */
    date: string;
    source: string;
    disclaimer: string;
    /** No rate saved yet: when it fills up. */
    empty: string;
  };
};

export type BillingSettingsValues = {
  currency: "EUR" | "USD";
  /** What the inputs hold: plain decimals ("5.50"). */
  openrouterFeePct: string;
  defaultMonthlyFee: string;
  defaultMarginPct: string;
  taxes: "excluded" | "included";
};

export type BillingSettingsTemplateProps = {
  texts: BillingSettingsTexts;
  hrefs: Record<SettingsSection, string>;
  values: BillingSettingsValues;
  errors?: Partial<Record<"openrouterFeePct" | "defaultMonthlyFee" | "defaultMarginPct", string>>;
  /** The latest ECB rate, preformatted; null while none has been saved. */
  fx: { rate: string; date: string } | null;
  /** Fields currency, openrouterFeePct, defaultMonthlyFee, defaultMarginPct and taxes. */
  action: FormAction;
  notice?: { tone: "success" | "danger"; text: string };
};

/** Ajustes · Facturación: the instance's currency, OpenRouter fee, default price and taxes, and the ECB rate in use. */
export function BillingSettingsTemplate({ texts, hrefs, values, errors = {}, fx, action, notice }: BillingSettingsTemplateProps) {
  const f = texts.form;
  return (
    <SettingsFrame texts={texts.frame} current="billing" hrefs={hrefs} notice={notice}>
      <form action={action}>
        <Card title={f.title} footer={<SubmitButton pendingLabel={f.submitting}>{f.submit}</SubmitButton>}>
          <div className={styles.fields}>
            <Field label={f.currency.label}>
              {(p) => (
                <Select {...p} name="currency" defaultValue={values.currency}>
                  <option value="EUR">EUR</option>
                  <option value="USD">USD</option>
                </Select>
              )}
            </Field>
            <Field label={f.taxes.label} help={f.taxes.help}>
              {(p) => (
                <Select {...p} name="taxes" defaultValue={values.taxes}>
                  <option value="excluded">{f.taxes.excluded}</option>
                  <option value="included">{f.taxes.included}</option>
                </Select>
              )}
            </Field>
            <InlineAlert tone="warn" className={styles.full}>
              {f.currency.warning}
            </InlineAlert>
            <Field label={f.openrouterFee.label} help={f.openrouterFee.help} error={errors.openrouterFeePct}>
              {(p) => <Input {...p} name="openrouterFeePct" inputMode="decimal" autoComplete="off" defaultValue={values.openrouterFeePct} />}
            </Field>
            <Field
              label={fill(f.defaultFee.label, { currency: values.currency })}
              help={f.defaultFee.help}
              error={errors.defaultMonthlyFee}
            >
              {(p) => <Input {...p} name="defaultMonthlyFee" inputMode="decimal" autoComplete="off" defaultValue={values.defaultMonthlyFee} />}
            </Field>
            <Field label={f.defaultMargin.label} help={f.defaultMargin.help} error={errors.defaultMarginPct}>
              {(p) => <Input {...p} name="defaultMarginPct" inputMode="decimal" autoComplete="off" defaultValue={values.defaultMarginPct} />}
            </Field>
          </div>
        </Card>
      </form>

      <Card title={texts.fx.title} aside={texts.fx.source}>
        <div className={styles.stack}>
          {fx === null ? (
            <EmptyState>{texts.fx.empty}</EmptyState>
          ) : (
            <p>
              <span className={styles.strong}>{fill(texts.fx.rate, { rate: fx.rate })}</span>{" "}
              <span className={styles.muted}>{fill(texts.fx.date, { date: fx.date })}</span>
            </p>
          )}
          <p className={styles.note}>{texts.fx.disclaimer}</p>
        </div>
      </Card>
    </SettingsFrame>
  );
}
