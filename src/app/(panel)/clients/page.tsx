import type { Metadata } from "next";
import { Suspense } from "react";

import { botsOfClients, type Bot } from "@/cores/bots";
import { breakdown, instanceBilling, type Breakdown } from "@/cores/billing";
import { listClients, type Client, type ClientStatus } from "@/cores/clients";
import { sources } from "@/cores/infra";
import { getLocale } from "@/app/_chrome/chrome";
import { safeErrorCode } from "@/platform/db";
import type { AdminScope } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import type { ClientRow } from "@/ui/templates/clients/ClientsListTemplate";
import { ClientsListTemplate } from "@/ui/templates/clients/ClientsListTemplate";
import { fill } from "@/ui/templates/fill";
import { ActionFinding } from "@/ui/templates/home/ActionFinding";
import { ErrorsFinding } from "@/ui/templates/home/ErrorsFinding";

import { countedConversations } from "../_activity";
import { requireAdmin } from "../_auth/access";
import { clientsMoneyView } from "../_billing/clients";
import { adminFinding } from "../_billing/findings";
import { monthStart, utcDay } from "../_billing/format";
import { UncappedFinding } from "../_billing/UncappedFinding";
import { first, type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { recentErrors } from "../activity/_recent-errors";

/** Bots named under a client; the rest are counted as "+N". */
const BOT_NAMES = 3;
/** The most ids one grouped read takes. */
const GROUP = 200;
const STATUSES = ["active", "archived", "all"] as const;
type Tab = (typeof STATUSES)[number];

/** `/clients` with the given query; the active tab and an empty search are left out of the URL. */
function clientsHref(query: { status?: Tab; q?: string }): string {
  const params = new URLSearchParams();
  if (query.status && query.status !== "active") params.set("status", query.status);
  if (query.q) params.set("q", query.q);
  const search = params.toString();
  return search ? `/clients?${search}` : "/clients";
}

/** Every client of the filter: the money view is a summary and has no pages (DESIGN §7). */
async function everyClient(scope: AdminScope, status: Tab, search?: string): Promise<Client[]> {
  const clients: Client[] = [];
  let cursor: string | undefined;
  do {
    const page = await listClients(scope, { status, search, cursor, limit: 100 });
    clients.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return clients;
}

/** The month's breakdown, or null when it could not be read: the list stays, with a notice and a retry. */
async function monthBreakdown(scope: AdminScope, month: string): Promise<Breakdown | null> {
  try {
    return await breakdown(scope, { month });
  } catch (error) {
    console.error(`Reading the month's breakdown failed: ${safeErrorCode(error)}`);
    return null;
  }
}

async function botsByClient(scope: AdminScope, clientIds: string[]): Promise<Record<string, { items: Bot[]; total: number }>> {
  const groups = [];
  for (let i = 0; i < clientIds.length; i += GROUP) {
    groups.push(botsOfClients(scope, { clientIds: clientIds.slice(i, i + GROUP), perClient: BOT_NAMES }));
  }
  return Object.assign({}, ...(await Promise.all(groups)));
}

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.clients.list.title };
}

export default async function ClientsPage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireAdmin();
  const params = await searchParams;
  const status: Tab = STATUSES.find((s) => s === first(params.status)) ?? "active";
  // The core rejects longer searches; a longer one cannot match a name anyway.
  const q = first(params.q)?.trim().slice(0, 120) || undefined;
  const { scope } = signed;
  const now = new Date();
  const today = utcDay(now);

  const total = (s: ClientStatus) => listClients(scope, { status: s, limit: 1 }).then((p) => p.total);
  const [clients, month, settings, active, archived, conversations, infraSources, errors, locale] = await Promise.all([
    everyClient(scope, status, q),
    monthBreakdown(scope, monthStart(today)),
    instanceBilling(scope),
    total("active"),
    total("archived"),
    countedConversations(scope, { by: "client", since: new Date(`${monthStart(today)}T00:00:00Z`) }),
    sources(scope),
    recentErrors(scope),
    getLocale(),
  ]);
  const listed = clients.map((c) => c.id);
  const bots = await botsByClient(scope, [...new Set([...listed, ...(month?.clients.map((c) => c.clientId) ?? [])])]);
  const m = dictionary(locale);
  const c = m.clients;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const number = new Intl.NumberFormat(locale);

  const view = clientsMoneyView({
    locale,
    m,
    today,
    now,
    breakdown: month,
    feePct: settings.openrouterFeePct,
    conversations,
    botCounts: Object.fromEntries(Object.entries(bots).map(([id, group]) => [id, group.total])),
    listed,
    archived: clients.filter((client) => client.status === "archived").map((client) => client.id),
    railwayInUse: infraSources.some((source) => source.kind === "railway" && source.links.length > 0),
  });
  const finding = await adminFinding(scope, { locale, m, today, errors });
  // The clients already listed answer it unless the list is filtered.
  const activeClientIds = async () => {
    if (status !== "archived" && q === undefined) return clients.filter((client) => client.status === "active").map((client) => client.id);
    return (await everyClient(scope, "active")).map((client) => client.id);
  };

  const rows: ClientRow[] = clients.map((client) => ({
    id: client.id,
    name: client.name,
    // Clients have no coat of their own yet: the swatch stays neutral.
    coat: "",
    href: `/clients/${client.id}`,
    status: client.status,
    bots: bots[client.id]?.items.map((bot) => bot.name) ?? [],
    botsMore: Math.max(0, (bots[client.id]?.total ?? 0) - (bots[client.id]?.items.length ?? 0)),
    users: null,
    conversations30d: null,
    created: date.format(client.createdAt),
    money: view.moneyOf(client.id),
  }));
  const tabLabel = c.tabs[status];
  const hasClients = active + archived > 0;

  return (
    <PanelShell signed={signed} section="clients" path={clientsHref({ status, q })}>
      <ClientsListTemplate
        texts={{
          ...c.list,
          noResults: q ? fill(c.noResultsQuery, { query: q, tab: tabLabel }) : fill(c.noResults, { tab: tabLabel }),
        }}
        subtitle={
          hasClients
            ? (view.subtitle ?? fill(c.subtitle, { active: number.format(active), archived: number.format(archived) }))
            : c.emptySubtitle
        }
        newClientHref="/clients/new"
        // The template demotes its empty-state button as soon as a finding is set: without clients there is none.
        // The uncapped one reads bot by bot, so it streams in after the page.
        finding={
          finding !== null ? (
            finding.kind === "errors" ? (
              <ErrorsFinding {...finding.props} />
            ) : (
              <ActionFinding {...finding.props} />
            )
          ) : hasClients ? (
            <Suspense fallback={null}>
              <UncappedFinding scope={scope} locale={locale} m={m} activeClientIds={activeClientIds} />
            </Suspense>
          ) : undefined
        }
        rows={rows}
        hasClients={hasClients}
        meta={`${plural(locale, c.count, rows.length)} · ${view.meta}`}
        filters={{
          action: "/clients",
          query: q,
          hidden: status === "active" ? undefined : { status },
          statusTabs: STATUSES.map((s) => ({ href: clientsHref({ status: s, q }), label: c.tabs[s], current: s === status })),
          clearHref: clientsHref({ status }),
        }}
        billing={view.billing}
      />
    </PanelShell>
  );
}
