import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { listAppearances } from "@/cores/appearances";
import { getAgentSettings, getBot } from "@/cores/bots";
import { getClient } from "@/cores/clients";
import { listConversations } from "@/cores/conversations";
import { getForm } from "@/cores/leads";
import { dictionary, plural } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { conversationsLast30Days } from "../../_activity";
import { requireScope } from "../../_auth/access";
import type { Names } from "../../conversations/_labels";
import { conversationRows } from "../../conversations/_rows";
import { first, type SearchParams } from "../../_params";
import { PanelShell } from "../../_shell/PanelShell";
import { modelOptions } from "../_models";
import { botAgentAction } from "./actions";
import { BotDetailScreen } from "./BotDetailScreen";

/** How many conversations the summary lists; the rest are one click away. */
const RECENT = 5;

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
  const [client, appearances, settings, leadForm, locale] = await Promise.all([
    getClient(scope, bot.clientId),
    listAppearances(scope, { botId: bot.id, limit: 100 }),
    tab === "agent" ? getAgentSettings(scope, bot.id) : null,
    // The contact form's summary for the tools card, on the admin's Agente tab only.
    tab === "agent" ? getForm(scope, bot.id) : null,
    getLocale(),
  ]);
  const m = dictionary(locale);
  const b = m.bots;
  const d = b.detail;
  const number = new Intl.NumberFormat(locale);
  // The summary's latest conversations and each appearance's last-30-days count; the Agente tab needs neither.
  const [latest, recent] =
    tab === "summary"
      ? await Promise.all([
          listConversations(scope, { botId: bot.id, limit: RECENT }),
          Promise.all(appearances.items.map((a) => conversationsLast30Days(scope, { appearanceId: a.id }))),
        ])
      : [null, []];
  const names: Names = { bots: new Map([[bot.id, bot]]), appearances: new Map(appearances.items.map((a) => [a.id, a])) };

  return (
    <PanelShell signed={signed} section="bots" path={tab === "agent" ? `${base}?tab=agent` : base}>
      <BotDetailScreen
        bot={{
          name: bot.name,
          status: bot.status,
          subtitle: fill(d.subtitle, { client: client?.name ?? "", appearances: plural(locale, d.appearancesCount, appearances.total) }),
        }}
        appearances={appearances.items.map((a, i) => ({
          id: a.id,
          name: a.name,
          domain: a.domains.length > 1 ? `${a.domains[0]} +${a.domains.length - 1}` : (a.domains[0] ?? ""),
          coat: a.accent,
          conversations30d: typeof recent[i] === "number" ? number.format(recent[i]) : null,
          href: `${base}/appearances/${a.id}`,
        }))}
        // Findings and KPIs wait for the analytics of a later stage.
        kpis={[]}
        recent={latest === null ? [] : conversationRows(latest.items, names, locale, m.conversations)}
        tab={tab}
        links={{
          summary: base,
          agent: `${base}?tab=agent`,
          // The appearances live in the summary's card; the hash keeps the tab's link distinct.
          appearances: `${base}#appearances`,
          conversations: `/conversations?bot=${bot.id}`,
          knowledge: `/knowledge/catalogue?bot=${bot.id}`,
          // The admin reads contacts per bot; a client user in its list, filtered to this bot.
          contacts: admin ? `${base}/contacts` : `/contacts?bot=${bot.id}`,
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
                // Only the contact form's tool exists yet; the card grows as the other cores bring theirs.
                tools:
                  leadForm === null
                    ? undefined
                    : [
                        {
                          key: "leads",
                          state: leadForm.enabled ? "active" : "off",
                          reason: leadForm.enabled
                            ? `${plural(locale, m.leads.tool.fields, leadForm.fields.length)} · ${leadForm.webhook.enabled ? m.leads.tool.webhookOn : m.leads.tool.webhookOff}`
                            : m.leads.tool.off,
                          href: `${base}/contact-form`,
                        },
                      ],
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
