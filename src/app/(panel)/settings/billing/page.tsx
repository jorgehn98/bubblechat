import type { Metadata } from "next";

import { getLocale } from "@/app/_chrome/chrome";
import { instanceBilling } from "@/cores/billing";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { decimalValue, mediumDate, monthYear, rate } from "../../_billing/format";
import { PanelShell } from "../../_shell/PanelShell";
import { SETTINGS_HREFS } from "../_hrefs";
import { unclosedMonth } from "./_unclosed";
import { billingSettingsAction } from "./actions";
import { BillingSettingsScreen } from "./BillingSettingsScreen";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: `${m.settingsFrame.tabs.billing} · ${m.settingsFrame.title}` };
}

export default async function BillingSettingsPage() {
  const signed = await requireAdmin();
  const [{ lastFx, currency, openrouterFeePct, defaultMonthlyFee, defaultMarginPct, taxes }, locale, unclosed] = await Promise.all([
    instanceBilling(signed.scope),
    getLocale(),
    unclosedMonth(signed.scope),
  ]);
  const m = dictionary(locale);

  return (
    <PanelShell signed={signed} section="settings" path="/settings/billing">
      <BillingSettingsScreen
        texts={{ frame: m.settingsFrame, form: m.billingSettings.form, fx: m.billingSettings.fx }}
        hrefs={SETTINGS_HREFS}
        values={{
          currency,
          openrouterFeePct: decimalValue(locale, openrouterFeePct),
          defaultMonthlyFee: decimalValue(locale, defaultMonthlyFee),
          defaultMarginPct: decimalValue(locale, defaultMarginPct),
          taxes,
        }}
        fx={lastFx === null ? null : { rate: rate(locale, lastFx.usdPerEur), date: mediumDate(locale, lastFx.day) }}
        unclosed={unclosed === null ? null : monthYear(locale, unclosed)}
        action={billingSettingsAction}
      />
    </PanelShell>
  );
}
