import type { FormAction } from "../form-action";
import { MonthPicker } from "../MonthPicker";
import { SubmitButton } from "../SubmitButton";
import styles from "./spend.module.css";
import { SpendBreakdown } from "./SpendBreakdown";
import type { SpendBreakdownTexts, SpendMonthView } from "./SpendBreakdown";
import { CloseNowDialog, SpendMonths } from "./SpendMonths";
import type { ClosedMonth, SpendMonthsTexts } from "./SpendMonths";
import { SpendPricing } from "./SpendPricing";
import type { SpendPricingField, SpendPricingTexts } from "./SpendPricing";
import { SpendSource } from "./SpendSource";
import type { SpendSourceTexts, SpendSourceView } from "./SpendSource";
import { SpendSplitCard } from "./SpendSplits";
import type { SpendSplit, SpendSplitTexts } from "./SpendSplits";
import type { UnclosedMonth } from "./spend";

export type SpendTexts = {
  /** "Actualizar ahora", only used with `actions.refresh`. */
  refresh: { label: string; pending: string };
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
  pricing: { currency: string; fee: SpendPricingField; margin: SpendPricingField; unclosed?: UnclosedMonth | null };
  source: SpendSourceView;
  actions: {
    /** Per month: a Server Function bound to its id (`recloseMonth`). */
    reclose: (month: string) => FormAction;
    savePricing: FormAction;
    saveSource: FormAction;
    /** Without it there is no "Actualizar ahora". */
    refresh?: FormAction;
  };
  /** Each changes with the results of its own form, which is uncontrolled and mounts again with what they carry. */
  formKey?: { pricing: number; source: number };
};

/**
 * The Gasto tab of a client (admin only): the month's breakdown, the AI split by bot, model and purpose,
 * closed months, and the client's price and infrastructure source. Takes the admin's figures only: the
 * client's own screens have no such props.
 */
export function SpendTab({ texts, month, block, pricing, source, actions, formKey }: SpendTabProps) {
  const state = block.status === "ready" ? ("ready" as const) : block.status;
  const split = (pick: keyof SpendTexts["splits"]) =>
    block.status === "ready" ? { split: block.splits[pick] } : block.status;
  const stuck = block.status === "ready" ? block.view.closeNow : null;

  return (
    <>
      <MonthPicker value={month.value} options={month.options} action={month.action} hidden={month.hidden} texts={{ month: texts.month.label, apply: texts.month.submit }} />

      <SpendBreakdown
        texts={texts.breakdown}
        monthLabel={month.label}
        block={block.status === "ready" ? { status: "ready", view: block.view } : block}
        close={stuck ? <CloseNowDialog texts={texts.months} label={month.label} action={actions.reclose(stuck)} /> : undefined}
        refresh={
          actions.refresh && (
            <form action={actions.refresh}>
              <SubmitButton variant="secondary" size="sm" icon="refresh" pendingLabel={texts.refresh.pending}>
                {texts.refresh.label}
              </SubmitButton>
            </form>
          )
        }
      />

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

      <SpendPricing key={`pricing-${formKey?.pricing}`} texts={texts.pricing} {...pricing} action={actions.savePricing} />
      <SpendSource key={`source-${formKey?.source}`} texts={texts.source} source={source} unclosed={pricing.unclosed} action={actions.saveSource} />
    </>
  );
}
