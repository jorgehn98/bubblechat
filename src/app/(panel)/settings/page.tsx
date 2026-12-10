import type { Metadata } from "next";

import { getBrand, getLocale } from "@/app/_chrome/chrome";
import { getDefaultBranding } from "@/cores/appearances";
import { getSettings } from "@/cores/instance";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../_auth/access";
import { PanelShell } from "../_shell/PanelShell";
import { SETTINGS_HREFS } from "./_hrefs";
import { brandingAction, logoAction, settingsAction } from "./actions";
import { SettingsScreen } from "./SettingsScreen";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.settingsFrame.title };
}

export default async function SettingsPage() {
  const signed = await requireAdmin();
  const [settings, branding, brand, locale] = await Promise.all([
    getSettings(signed.scope),
    getDefaultBranding(signed.scope),
    getBrand(),
    getLocale(),
  ]);
  const m = dictionary(locale);
  return (
    <PanelShell signed={signed} section="settings" path="/settings">
      <SettingsScreen
        texts={m.settings}
        frame={m.settingsFrame}
        hrefs={SETTINGS_HREFS}
        tooLarge={m.errors.codes.too_large}
        fileTexts={m.common.file}
        values={{
          panelName: settings.panelName ?? "",
          accent: settings.accent ?? "",
          sourceUrl: settings.sourceUrl ?? "",
          internalHosts: settings.internalHosts.join("\n"),
        }}
        logoUrl={settings.hasLogo ? brand.logoUrl : undefined}
        settingsAction={settingsAction}
        logoAction={logoAction}
        brandingValues={branding}
        brandingAction={brandingAction}
      />
    </PanelShell>
  );
}