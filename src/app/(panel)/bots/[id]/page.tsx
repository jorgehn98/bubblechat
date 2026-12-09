import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { listAppearances } from "@/cores/appearances";
import { getAgentSettings, getBot } from "@/cores/bots";
import { getClient } from "@/cores/clients";
import { dictionary, plural } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../../_auth/access";
import { first, type SearchParams } from "../../_params";
import { PanelShell } from "../../_shell/PanelShell";
import { modelOptions } from "../_models";
import { botAgentAction } from "./actions";
import { BotDetailScreen } from "./BotDetailScreen";

export default async function BotPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const signed = await requireScope();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { scope } = signed;
  // A malformed, unknown or another client's id is null, all the same.
  const bot = await getBot(scope, id);
  if (bot === null) notFound();
  const admin = scope.kind === "admin";
  // Only the admin has an Agente tab: a client user asking for it gets the summary, and its data is never read.
  const tab = admin && first(query.tab) === "agent" ? "agent" : "summary";
  const base = `/bots/${bot.id}`;
  const [client, appearances, settings, locale] = await Promise.all([
    getClient(scope, bot.clientId),
    listAppearances(scope, { botId: bot.id, limit: 100 }),
    tab === "agent" ? getAgentSettings(scope, bot.id) : null,
    getLocale(),
  ]);
  const b = dictionary(locale).bots;
  const d = b.detail;

  return (
    <PanelShell signed={signed} section="bots" path={tab === "agent" ? `${base}?tab=agent` : base}>
      <BotDetailScreen
        bot={{
          name: bot.name,
          status: bot.status,
          subtitle: fill(d.subtitle, { client: client?.name ?? "", appearances: plural(locale, d.appearancesCount, appearances.total) }),
        }}
        appearances={appearances.items.map((a) => ({
          id: a.id,
          name: a.name,
          domain: a.domains.length > 1 ? `${a.domains[0]} +${a.domains.length - 1}` : (a.domains[0] ?? ""),
          coat: a.accent,
          // Conversations arrive with their core (T06): the figure is left out.
          conversations30d: null,
          href: `${base}/appearances/${a.id}`,
        }))}
        // Findings and KPIs come with the conversations (T06).
        kpis={[]}
        recent={[]}
        tab={tab}
        links={{
          summary: base,
          agent: `${base}?tab=agent`,
          // The appearances live in the summary's card; the hash keeps the tab's link distinct.
          appearances: `${base}#appearances`,
          conversations: `/conversations?bot=${bot.id}`,
          knowledge: `/knowledge/catalogue?bot=${bot.id}`,
          newAppearance: admin ? `${base}/appearances/new` : undefined,
        }}
        canEditAgent={admin}
        agent={
          settings === null
            ? undefined
            : {
                values: settings,
                models: modelOptions([settings.model, ...settings.fallbackModels]),
                texts: { ...b.fields, ...b.agent },
              }
        }
        texts={{
          status: d.status,
          appearancesLabel: d.appearancesLabel,
          in30d: d.in30d,
          tabsLabel: d.tabsLabel,
          tabs: d.tabs,
          kpis: { title: d.kpisTitle },
          recent: d.recent,
          appearances: d.appearances,
          conversation: d.conversation,
        }}
        action={botAgentAction.bind(null, bot.id)}
      />
    </PanelShell>
  );
}
