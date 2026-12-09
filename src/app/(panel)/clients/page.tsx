import { listUsers } from "@/cores/access";
import { listBots } from "@/cores/bots";
import { listClients, type Client, type ClientStatus } from "@/cores/clients";
import { getLocale } from "@/app/_chrome/chrome";
import { InvalidCursorError } from "@/platform/db";
import { dictionary, plural } from "@/platform/i18n";
import type { ClientRow } from "@/ui/templates/clients/ClientsListTemplate";
import { ClientsListTemplate } from "@/ui/templates/clients/ClientsListTemplate";
import { fill } from "@/ui/templates/fill";

import { conversationsLast30Days } from "../_activity";
import { requireAdmin } from "../_auth/access";
import { first, type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";

const PAGE_SIZE = 25;
const STATUSES = ["active", "archived", "all"] as const;
type Tab = (typeof STATUSES)[number];

/** `/clients` with the given query; the active tab and an empty search are left out of the URL. */
function clientsHref(query: { status?: Tab; q?: string; cursor?: string }): string {
  const params = new URLSearchParams();
  if (query.status && query.status !== "active") params.set("status", query.status);
  if (query.q) params.set("q", query.q);
  if (query.cursor) params.set("cursor", query.cursor);
  const search = params.toString();
  return search ? `/clients?${search}` : "/clients";
}

export default async function ClientsPage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireAdmin();
  const params = await searchParams;
  const status: Tab = STATUSES.find((s) => s === first(params.status)) ?? "active";
  // The core rejects longer searches; a longer one cannot match a name anyway.
  const q = first(params.q)?.trim().slice(0, 120) || undefined;
  const cursor = first(params.cursor)?.slice(0, 512) || undefined;
  const path = clientsHref({ status, q, cursor });
  const { scope } = signed;

  const list = (from: string | undefined) => listClients(scope, { status, search: q, cursor: from, limit: PAGE_SIZE });
  // A cursor that does not decode (edited, or from another filter) starts again from the first page.
  const page = await list(cursor).catch((error: unknown) => {
    if (error instanceof InvalidCursorError) return list(undefined);
    throw error;
  });
  const total = (s: ClientStatus) => listClients(scope, { status: s, limit: 1 }).then((p) => p.total);
  const [active, archived, userCounts, bots, recent, locale] = await Promise.all([
    total("active"),
    total("archived"),
    Promise.all(page.items.map((c) => listUsers(scope, { clientId: c.id, limit: 1 }).then((p) => p.total))),
    // The client's bots by name: the core's first page, of at most 100.
    Promise.all(page.items.map((c) => listBots(scope, { clientId: c.id, limit: 100 }))),
    Promise.all(page.items.map((c) => conversationsLast30Days(scope, { clientId: c.id }))),
    getLocale(),
  ]);
  const m = dictionary(locale);
  const c = m.clients;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const number = new Intl.NumberFormat(locale);
  /** A figure, or null (the cell shows the dash) when its count could not be read. */
  const count = (value: number | null | undefined) => (typeof value === "number" ? number.format(value) : null);

  const rows: ClientRow[] = page.items.map((client: Client, i) => ({
    id: client.id,
    name: client.name,
    // Clients have no coat of their own yet: the swatch stays neutral.
    coat: "",
    href: `/clients/${client.id}`,
    status: client.status,
    bots: bots[i]?.items.map((bot) => bot.name) ?? [],
    users: number.format(userCounts[i] ?? 0),
    conversations30d: count(recent[i]),
    created: date.format(client.createdAt),
  }));
  const tabLabel = c.tabs[status];
  const hasClients = active + archived > 0;

  return (
    <PanelShell signed={signed} section="clients" path={path}>
      <ClientsListTemplate
        texts={{
          ...c.list,
          noResults: q ? fill(c.noResultsQuery, { query: q, tab: tabLabel }) : fill(c.noResults, { tab: tabLabel }),
        }}
        subtitle={
          hasClients
            ? fill(c.subtitle, { active: number.format(active), archived: number.format(archived) })
            : c.emptySubtitle
        }
        newClientHref="/clients/new"
        rows={rows}
        hasClients={hasClients}
        meta={plural(locale, c.count, page.total)}
        filters={{
          action: "/clients",
          query: q,
          hidden: status === "active" ? undefined : { status },
          statusTabs: STATUSES.map((s) => ({ href: clientsHref({ status: s, q }), label: c.tabs[s], current: s === status })),
          clearHref: clientsHref({ status }),
        }}
        pagination={
          cursor || page.nextCursor
            ? {
                label: c.pages.label,
                status: fill(c.pages.status, { count: number.format(rows.length), total: number.format(page.total) }),
                previous: { label: c.pages.previous, href: cursor ? clientsHref({ status, q }) : undefined },
                next: { label: c.pages.next, href: page.nextCursor ? clientsHref({ status, q, cursor: page.nextCursor }) : undefined },
              }
            : undefined
        }
      />
    </PanelShell>
  );
}