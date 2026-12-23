import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { listUsers } from "@/cores/access";
import { appearancesOfBots } from "@/cores/appearances";
import { clientBreakdown, clientPricing, instanceBilling, type ClientBreakdown } from "@/cores/billing";
import { alertKeyStatus } from "@/cores/alerts";
import { ingestKeyStatus } from "@/cores/ingest";
import { listBots } from "@/cores/bots";
import { getClient, getClients, type Client } from "@/cores/clients";
import { connection, projects, sources } from "@/cores/infra";
import { clientAccount } from "@/cores/models";
import { getEnv } from "@/platform/config/env";
import { safeErrorCode } from "@/platform/db";
import type { AdminScope } from "@/platform/domain";
import { dictionary, plural, type Locale } from "@/platform/i18n";
import type { SpendTabProps } from "@/ui/templates/client/SpendTab";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../../_auth/access";
import { utcDay } from "../../_billing/format";
import { first, type SearchParams } from "../../_params";
import { PanelShell } from "../../_shell/PanelShell";
import { shownOf, userStatus } from "../../_users";
import { ALERT_EXAMPLE, ALERTS_GUIDE_URL, alertKeyView } from "./_alerts";
import { INGEST_GUIDE_URL, ingestEndpoints, ingestKeyView } from "./_ingest";
import { accountView } from "./_openrouter";
import { spendBlock, spendMonth, spendPricingView, spendSourceView } from "./_spend";
import { clientAction } from "./actions";
import { alertKeyAction } from "./alert-actions";
import { ClientDetailScreen } from "./ClientDetailScreen";
import { ingestKeyAction } from "./ingest-actions";
import { spendAction } from "./spend-actions";

/** The Gasto tab: the month's breakdown, which may fail on its own, and the client's price and source. */
async function spendTab(
  scope: AdminScope,
  { client, requested, botNames, locale }: { client: Client; requested: string | undefined; botNames: ReadonlyMap<string, string>; locale: Locale },
): Promise<Omit<SpendTabProps, "actions">> {
  const m = dictionary(locale);
  const now = new Date();
  const today = utcDay(now);
  const { month, picker } = spendMonth(locale, requested, today);
  const base = `/clients/${client.id}`;
  const breakdown: Promise<ClientBreakdown | null> = clientBreakdown(scope, { clientId: client.id, month }).catch((error: unknown) => {
    console.error(`Reading a client's breakdown failed: ${safeErrorCode(error)}`);
    return null;
  });
  const [data, pricing, instance, sourceList, projectList, railway] = await Promise.all([
    breakdown,
    clientPricing(scope, { clientId: client.id }),
    instanceBilling(scope),
    sources(scope),
    projects(scope),
    connection(scope),
  ]);
  const others = sourceList.filter((source) => source.links.length > 0).map((source) => source.clientId);
  const clients = await getClients(scope, { ids: others.slice(0, 200) });

  return {
    texts: m.spend,
    month: { ...picker, action: base, hidden: { tab: "spend" } },
    block:
      data === null
        ? { status: "error", lastGood: null, retryHref: `${base}?tab=spend&month=${picker.value}` }
        : spendBlock({ locale, m, data, botNames, today, now }),
    pricing: spendPricingView(locale, pricing, instance, data?.months ?? []),
    source: spendSourceView({
      locale,
      m,
      client,
      sources: sourceList,
      projects: projectList,
      connection: railway,
      clientNames: new Map(Object.values(clients).map((other) => [other.id, other.name])),
      currency: instance.currency,
      now,
    }),
  };
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const [{ scope }, { id }] = await Promise.all([requireAdmin(), params]);
  // Without the object the page answers 404. It must say so here too: a missing title in the streamed
  // metadata empties the 404's own.
  const client = await getClient(scope, id);
  if (client === null) notFound();
  return { title: client.name };
}

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const signed = await requireAdmin();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const requested = first(query.tab);
  const section =
    requested === "bots" || requested === "openrouter" || requested === "spend" || requested === "alerts" || requested === "ingest" ? requested : "users";
  const base = `/clients/${encodeURIComponent(id)}`;
  const requestedMonth = first(query.month)?.slice(0, 7);
  const path = section === "users" ? base : `${base}?tab=${section}`;
  // A malformed or unknown id is null, like one the scope cannot see.
  const client = await getClient(signed.scope, id);
  if (client === null) notFound();
  const [users, bots, account, locale] = await Promise.all([
    listUsers(signed.scope, { clientId: client.id, limit: 100 }),
    listBots(signed.scope, { clientId: client.id, limit: 100 }),
    clientAccount(signed.scope, client.id),
    getLocale(),
  ]);
  const appearances = await appearancesOfBots(signed.scope, { botIds: bots.items.map((bot) => bot.id), perBot: 100 });
  const spend =
    section === "spend"
      ? await spendTab(signed.scope, { client, requested: requestedMonth, locale, botNames: new Map(bots.items.map((bot) => [bot.id, bot.name])) })
      : undefined;
  const alertKey = section === "alerts" ? await alertKeyStatus(signed.scope, client.id) : undefined;
  const ingestKey = section === "ingest" ? await ingestKeyStatus(signed.scope, client.id) : undefined;
  const endpoints = section === "ingest" ? ingestEndpoints(getEnv().BUBBLECHAT_PUBLIC_URL) : undefined;
  const m = dictionary(locale);
  const c = m.clients;
  const usersCount = plural(locale, c.users, users.total);

  return (
    <PanelShell signed={signed} section="clients" path={spend ? `${base}?tab=spend&month=${spend.month.value}` : path}>
      <ClientDetailScreen
        texts={c.detail}
        intros={{ created: c.created, reset: c.reset }}
        client={{
          name: client.name,
          coat: "",
          status: client.status,
          subtitle: fill(c.subtitleDetail, {
            date: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(client.createdAt),
            users: usersCount,
          }),
        }}
        section={section}
        tabs={{
          users: base,
          bots: `${base}?tab=bots`,
          openrouter: `${base}?tab=openrouter`,
          spend: `${base}?tab=spend`,
          alerts: `${base}?tab=alerts`,
          ingest: `${base}?tab=ingest`,
        }}
        openrouter={accountView(m, account)}
        meta={{ users: shownOf(locale, c, users.items.length, users.total), bots: plural(locale, c.bots, bots.total) }}
        renameHref={`${base}/rename`}
        users={users.items.map((user) => ({
          id: user.id,
          name: user.name,
          email: user.email,
          status: userStatus(user),
        }))}
        bots={bots.items.map((bot) => ({
          id: bot.id,
          name: bot.name,
          href: `/bots/${bot.id}`,
          status: bot.status,
          appearances: (appearances[bot.id] ?? []).map((a) => ({ id: a.id, name: a.name, coat: a.accent })),
        }))}
        action={clientAction.bind(null, client.id)}
        spend={spend}
        spendAction={spendAction.bind(null, client.id)}
        alerts={
          alertKey === undefined
            ? undefined
            : {
                texts: c.alerts,
                endpoint: `${getEnv().BUBBLECHAT_PUBLIC_URL}/api/alerts`,
                alertKey: alertKeyView(locale, alertKey, new Date()),
                clientActive: client.status === "active",
                example: ALERT_EXAMPLE,
                guideHref: ALERTS_GUIDE_URL,
              }
        }
        alertAction={alertKeyAction.bind(null, client.id)}
        ingest={
          ingestKey === undefined || endpoints === undefined
            ? undefined
            : {
                texts: c.ingest,
                documentsEndpoint: endpoints.documents,
                catalogueEndpoint: endpoints.catalogue,
                ingestKey: ingestKeyView(locale, ingestKey, new Date()),
                clientActive: client.status === "active",
                guideHref: INGEST_GUIDE_URL,
              }
        }
        ingestAction={ingestKeyAction.bind(null, client.id)}
      />
    </PanelShell>
  );
}