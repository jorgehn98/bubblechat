"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { setAnalyticsSettings } from "@/cores/analytics";
import { dictionary } from "@/platform/i18n";
import type { AnalyticsSettingsTemplateProps } from "@/ui/templates/settings/AnalyticsSettingsTemplate";

import { requireAdmin } from "../../_auth/access";
import { describePathErrors } from "../../_errors";

export type AnalyticsSettingsState = {
  notice?: AnalyticsSettingsTemplateProps["notice"];
  /** After a refusal: what was typed and the fields to fix. */
  values?: AnalyticsSettingsTemplateProps["values"];
  errors?: AnalyticsSettingsTemplateProps["errors"];
};

/** Saves the analytics model (an empty field turns analytics off) and the idle minutes. The core validates and audits. */
export async function analyticsSettingsAction(_previous: AnalyticsSettingsState, formData: FormData): Promise<AnalyticsSettingsState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const values = { model: String(formData.get("model") ?? ""), idleMinutes: String(formData.get("idleMinutes") ?? "") };
  try {
    await setAnalyticsSettings(scope, {
      model: values.model.trim() || null,
      // Number("") is 0: an empty field is not a number, not a too small one.
      idleMinutes: values.idleMinutes.trim() === "" ? Number.NaN : Number(values.idleMinutes),
    });
  } catch (error) {
    const described = describePathErrors(m, error, (path) =>
      path === "model" ? { key: "model", wording: "analyticsModel" } : path === "idleMinutes" ? { key: "idleMinutes" } : undefined,
    );
    if (described === null) throw error;
    return { values, errors: described.fields, ...(described.form === undefined ? {} : { notice: { tone: "danger", text: described.form } }) };
  }
  refresh();
  return { notice: { tone: "success", text: m.analyticsSettings.saved } };
}
