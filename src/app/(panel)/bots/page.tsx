import type { Metadata } from "next";

import { getLocale } from "@/app/_chrome/chrome";
import { appearancesOfBots } from "@/cores/appearances";
import { agentModels, listBots, type Bot } from "@/cores/bots";
import { getClient, getClients } from "@/cores/clients";
import { capStates } from "@/cores/models";
import { dictionary, plural } from "@/platform/i18n";
import { BotsListTemplate, type AdminBotRow, type BotRow } from "@/ui/templates/bots/BotsListTemplate";
import { fill } from "@/ui/templates/fill";

import { activityOf, conversationsLast30Days } from "../_activity";
import { requireScope } from "../_auth/access";
import { PanelShell } from "../_shell/PanelShell";

/**
 * The core's page limit: the template has no pagination yet, so the list is its first page and
 * says how many exist when there are more.
 */
const LIST_LIMIT = 100;

export async function generateMetadata(): Promise<Metadata> {
  await requireScope();
  const m = dictionary(await getLocale());
  return { title: m.bots.list.title };
}

export default async function BotsPage() {
  const signed = await requireScope();
  const { scope } = signed;
  const [page, locale] = await Promise.all([listBots(scope, { limit: LIST_LIMIT }), getLocale()]);
  const m = dictionary(locale);
  const b = m.bots;
  const number = new Intl.NumberFormat(locale);

  // Everything the rows need is read at once, one grouped read per core for the whole page: the
  // appearances of the bots, the counts, and for the admin each bot's model and its client.
  const admin = scope.kind === "admin";
  const botIds = page.items.map((bot) => bot.id);
  const clientIds = admin ? [...new Set(page.items.map((bot) => bot.clientId))] : [];
  const [appearances, recent, models, clients, ownClient, caps] = await Promise.all([
    appearancesOfBots(scope, { botIds, perBot: LIST_LIMIT }),
    conversationsLast30Days(scope, { by: "bot", ids: botIds }),
    admin ? agentModels(scope, { botIds }) : Promise.resolve<Record<string, string>>({}),
    getClients(scope, { ids: clientIds }),
    scope.kind === "client" ? getClient(scope, scope.clientId) : null,
    // One read for the badge of every bot near or at its spend cap; only the admin sees it.
    admin ? capStates(scope, botIds) : new Map<string, "near" | "reached">(),
  ]);
  const figure = (id: string) => {
    const found = activityOf(recent, id);
    return found === null ? null : number.format(found);
  };
  const row = (bot: Bot): BotRow => ({
    id: bot.id,
    name: bot.name,
    href: `/bots/${bot.id}`,
    status: bot.status,
    appearances: (appearances[bot.id] ?? []).map((a) => ({ id: a.id, name: a.name, coat: a.accent })),
    conversations30d: figure(bot.id),
  });
  const meta =
    page.items.length >= page.total
      ? plural(locale, b.count, page.total)
      : fill(b.showing, { count: number.format(page.items.length), total: number.format(page.total) });

  if (scope.kind === "client") {
    const client = ownClient;
    return (
      <PanelShell signed={signed} section="bots" path="/bots">
        <BotsListTemplate
          scope="client"
          bots={page.items.map(row)}
          texts={{
            ...b.list,
            subtitle: fill(b.list.clientSubtitle, { client: client?.name ?? "" }),
            listTitle: b.list.clientListTitle,
            listMeta: meta,
            empty: b.list.clientEmpty,
          }}
        />
      </PanelShell>
    );
  }

  const rows: AdminBotRow[] = page.items.map((bot) => ({
    ...row(bot),
    // Clients have no coat of their own yet: the swatch stays neutral.
    client: { name: clients[bot.clientId]?.name ?? "", coat: "" },
    model: models[bot.id] ?? "",
    cap: caps.get(bot.id),
  }));

  return (
    <PanelShell signed={signed} section="bots" path="/bots">
      <BotsListTemplate
        scope="admin"
        bots={rows}
        newBotHref="/bots/new"
        texts={{ ...b.list, subtitle: b.list.adminSubtitle, listMeta: page.total === 0 ? undefined : meta }}
      />
    </PanelShell>
  );
}
