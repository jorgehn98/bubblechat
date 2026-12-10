import { getLocale } from "@/app/_chrome/chrome";
import { breakdown, instanceBilling } from "@/cores/billing";
import { safeErrorCode } from "@/platform/db";
import type { AdminScope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { addMonths, decimalValue, mediumDate, monthYear, rate, utcDay } from "../../_billing/format";
import { PanelShell } from "../../_shell/PanelShell";
import { SETTINGS_HREFS } from "../_hrefs";
import { billingSettingsAction } from "./actions";
import { BillingSettingsScreen } from "./BillingSettingsScreen";

/** The month before while some client has it open: a change of price here reaches it (BIL-D5). Null if it cannot be read. */
async function unclosedMonth(scope: AdminScope): Promise<string | null> {
  const month = addMonths(utcDay(), -1);
  try {
    const { clients } = await breakdown(scope, { month });
    return clients.some((client) => client.status === "provisional") ? month : null;
  } catch (error) {
    console.error(`Reading whether last month is closed failed: ${safeErrorCode(error)}`);
    return null;
  }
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
