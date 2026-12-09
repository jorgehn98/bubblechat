"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { setInstanceBilling } from "@/cores/billing";
import { dictionary } from "@/platform/i18n";
import { CURRENCIES } from "@/platform/money";
import type { BillingSettingsTemplateProps, BillingSettingsValues } from "@/ui/templates/settings/BillingSettingsTemplate";

import { requireAdmin } from "../../_auth/access";
import { decimalInput } from "../../_billing/format";
import { describeError } from "../../_errors";

export type BillingSettingsState = {
  notice?: { tone: "success" | "danger"; text: string };
  /** After a refusal: what was typed and the fields to fix. */
  values?: BillingSettingsValues;
  errors?: BillingSettingsTemplateProps["errors"];
};

const FIELDS = ["openrouterFeePct", "defaultMonthlyFee", "defaultMarginPct"] as const;

export async function billingSettingsAction(_previous: BillingSettingsState, formData: FormData): Promise<BillingSettingsState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  // Never defaulted: a request without them must not change the instance's currency or what the client reads of taxes.
  const currency = CURRENCIES.find((known) => known === formData.get("currency"));
  const taxes = (["excluded", "included"] as const).find((known) => known === formData.get("taxes"));
  if (currency === undefined || taxes === undefined) return { notice: { tone: "danger", text: m.errors.invalidInput } };
  const values: BillingSettingsValues = {
    currency,
    taxes,
    openrouterFeePct: String(formData.get("openrouterFeePct") ?? ""),
    defaultMonthlyFee: String(formData.get("defaultMonthlyFee") ?? ""),
    defaultMarginPct: String(formData.get("defaultMarginPct") ?? ""),
  };
  try {
    await setInstanceBilling(scope, {
      currency: values.currency,
      taxes: values.taxes,
      openrouterFeePct: decimalInput(values.openrouterFeePct),
      defaultMonthlyFee: decimalInput(values.defaultMonthlyFee),
      defaultMarginPct: decimalInput(values.defaultMarginPct),
    });
  } catch (error) {
    const described = describeError(m, error, FIELDS);
    if (described === null) throw error;
    return { values, errors: described.fields, ...(described.form === undefined ? {} : { notice: { tone: "danger", text: described.form } }) };
  }
  refresh();
  return { notice: { tone: "success", text: m.billingSettings.saved } };
}
