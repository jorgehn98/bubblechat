import type { Metadata } from "next";

import { getLocale } from "@/app/_chrome/chrome";
import { getClients } from "@/cores/clients";
import { connection, priceTable, projects, projectTokens, sources } from "@/cores/infra";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { PanelShell } from "../../_shell/PanelShell";
import { SETTINGS_HREFS } from "../_hrefs";
import { railwayView } from "./_view";
import { railwaySettingsAction } from "./actions";
import { RailwaySettingsScreen } from "./RailwaySettingsScreen";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: `${m.settingsFrame.tabs.railway} · ${m.settingsFrame.title}` };
}

export default async function RailwaySettingsPage() {
  const signed = await requireAdmin();
  const { scope } = signed;
  const [state, tokenList, projectList, sourceList, prices, locale] = await Promise.all([
    connection(scope),
    projectTokens(scope),
    projects(scope),
    sources(scope),
    priceTable(scope),
    getLocale(),
  ]);
  const linked = sourceList.filter((source) => source.links.length > 0).map((source) => source.clientId);
  const clients = await getClients(scope, { ids: linked.slice(0, 200) });
  const m = dictionary(locale);
  const { connection: connectionTexts, projectTokens: tokenTexts, projects: projectTexts, prices: priceTexts } = m.railwaySettings;

  return (
    <PanelShell signed={signed} section="settings" path="/settings/railway">
      <RailwaySettingsScreen
        texts={{ frame: m.settingsFrame, connection: connectionTexts, projectTokens: tokenTexts, projects: projectTexts, prices: priceTexts }}
        hrefs={SETTINGS_HREFS}
        {...railwayView({
          locale,
          m,
          connection: state,
          projectTokens: tokenList,
          projects: projectList,
          sources: sourceList,
          prices,
          clientNames: new Map(Object.values(clients).map((client) => [client.id, client.name])),
          now: new Date(),
        })}
        action={railwaySettingsAction}
      />
    </PanelShell>
  );
}
