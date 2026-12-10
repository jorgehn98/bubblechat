import type { Metadata } from "next";

import { getLocale } from "@/app/_chrome/chrome";
import { analyticsSettings } from "@/cores/analytics";
import { MODELS_CATALOGUE_URL } from "@/cores/models";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { PanelShell } from "../../_shell/PanelShell";
import { SETTINGS_HREFS } from "../_hrefs";
import { analyticsSettingsAction } from "./actions";
import { AnalyticsSettingsScreen } from "./AnalyticsSettingsScreen";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: `${m.settingsFrame.tabs.analytics} · ${m.settingsFrame.title}` };
}

export default async function AnalyticsSettingsPage() {
  const signed = await requireAdmin();
  const [{ model, idleMinutes }, locale] = await Promise.all([analyticsSettings(signed.scope), getLocale()]);
  const m = dictionary(locale);

  return (
    <PanelShell signed={signed} section="settings" path="/settings/analytics">
      <AnalyticsSettingsScreen
        texts={{ frame: m.settingsFrame, ...m.analyticsSettings.form }}
        hrefs={SETTINGS_HREFS}
        values={{ model: model ?? "", idleMinutes: String(idleMinutes) }}
        on={model !== null}
        modelsUrl={MODELS_CATALOGUE_URL}
        action={analyticsSettingsAction}
      />
    </PanelShell>
  );
}
