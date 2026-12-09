import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Select } from "../../controls/Select";
import type { FormAction } from "../form-action";
import styles from "./spend.module.css";
import { SpendBreakdown } from "./SpendBreakdown";
import type { SpendBreakdownTexts, SpendMonthView } from "./SpendBreakdown";
import { SpendMonths } from "./SpendMonths";
import type { ClosedMonth, SpendMonthsTexts } from "./SpendMonths";
import { SpendPricing } from "./SpendPricing";
import type { SpendPricingField, SpendPricingTexts } from "./SpendPricing";
import { SpendSource } from "./SpendSource";
import type { SpendSourceTexts, SpendSourceView } from "./SpendSource";
import { SpendSplitCard } from "./SpendSplits";
import type { SpendSplit, SpendSplitTexts } from "./SpendSplits";

export type SpendTexts = {
  /** The tab's label. */
  tab: string;
  month: { label: string; submit: string };
  breakdown: SpendBreakdownTexts;
  splits: { byBot: SpendSplitTexts; byModel: SpendSplitTexts; byPurpose: SpendSplitTexts };
  months: SpendMonthsTexts;
  /** Under a block that cannot be read while the breakdown failed. */
  unavailable: string;
  pricing: SpendPricingTexts;
  source: SpendSourceTexts;
};

export type SpendTabProps = {
  texts: SpendTexts;
  /** The month picker is a GET form: the page reads `month`; `hidden` keeps the page's other parameters. */
  month: {
    value: string;
    label: string;
    options: Array<{ value: string; label: string }>;
    action: string;
    hidden?: Record<string, string>;
  };
  /** What the month's reads gave: the breakdown, its three splits and the closed months. */
  block:
    | { status: "loading" }
    | { status: "error"; lastGood: string | null; retryHref: string }
    | { status: "ready"; view: SpendMonthView; splits: { byBot: SpendSplit; byModel: SpendSplit; byPurpose: SpendSplit }; closes: ClosedMonth[] };
  pricing: { currency: string; fee: SpendPricingField; margin: SpendPricingField };
  source: SpendSourceView;
  actions: {
    /** Per month: a Server Function bound to its id (`recloseMonth`). */
    reclose: (month: string) => FormAction;
    savePricing: FormAction;
    saveSource: FormAction;
  };
};

/**
 * The Gasto tab of a client (admin only): the month's breakdown, the AI split by bot, model and purpose,
 * closed months, and the client's price and infrastructure source. Takes the admin's figures only: the
 * client's own screens have no such props.
 */
export function SpendTab({ texts, month, block, pricing, source, actions }: SpendTabProps) {
  const state = block.status === "ready" ? ("ready" as const) : block.status;
  const split = (pick: keyof SpendTexts["splits"]) =>
    block.status === "ready" ? { split: block.splits[pick] } : (block.status as "loading" | "error");

  return (
    <>
      <form method="get" action={month.action} className={styles.picker}>
        {Object.entries(month.hidden ?? {}).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <Field label={texts.month.label}>
          {(p) => (
            <Select {...p} name="month" defaultValue={month.value}>
              {month.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Button type="submit">{texts.month.submit}</Button>
      </form>

      <SpendBreakdown texts={texts.breakdown} monthLabel={month.label} block={block.status === "ready" ? { status: "ready", view: block.view } : block} />

      <div className={styles.splits}>
        <SpendSplitCard texts={texts.splits.byBot} state={split("byBot")} />
        <SpendSplitCard texts={texts.splits.byPurpose} state={split("byPurpose")} />
        <SpendSplitCard texts={texts.splits.byModel} state={split("byModel")} mono wide />
      </div>

      <SpendMonths
        texts={texts.months}
        state={state}
        months={block.status === "ready" ? block.closes : null}
        unavailable={texts.unavailable}
        reclose={actions.reclose}
      />

      <SpendPricing texts={texts.pricing} currency={pricing.currency} fee={pricing.fee} margin={pricing.margin} action={actions.savePricing} />
      <SpendSource texts={texts.source} source={source} action={actions.saveSource} />
    </>
  );
}
