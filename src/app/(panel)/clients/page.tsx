import { countUsers } from "@/cores/access";
import { botsOfClients } from "@/cores/bots";
import { listClients, type Client, type ClientStatus } from "@/cores/clients";
import { getLocale } from "@/app/_chrome/chrome";
import { InvalidCursorError } from "@/platform/db";
import { dictionary, plural } from "@/platform/i18n";
import type { ClientRow } from "@/ui/templates/clients/ClientsListTemplate";
import { ClientsListTemplate } from "@/ui/templates/clients/ClientsListTemplate";
import { fill } from "@/ui/templates/fill";
import { ErrorsFinding } from "@/ui/templates/home/ErrorsFinding";

import { activityOf, conversationsLast30Days } from "../_activity";
import { activityHref } from "../activity/_query";
import { recentErrors, recentErrorsText } from "../activity/_recent-errors";
import { requireAdmin } from "../_auth/access";
import { first, type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";

const PAGE_SIZE = 25;
/** Bots named under a client; the rest are counted as "+N". */
const BOT_NAMES = 3;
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
  const clientIds = page.items.map((c) => c.id);
  const [active, archived, userCounts, bots, recent, errors, locale] = await Promise.all([
    total("active"),
    total("archived"),
    countUsers(scope, { clientIds }),
    // The total is the figure; the page only has to hold the few names the cell shows.
    botsOfClients(scope, { clientIds, perClient: BOT_NAMES }),
    conversationsLast30Days(scope, { by: "client", ids: clientIds }),
    recentErrors(scope),
    getLocale(),
  ]);
  const m = dictionary(locale);
  const c = m.clients;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const number = new Intl.NumberFormat(locale);
  /** A figure, or null (the cell shows the dash) when its count could not be read. */
  const count = (value: number | null) => (value === null ? null : number.format(value));

  const rows: ClientRow[] = page.items.map((client: Client) => ({
    id: client.id,
    name: client.name,
    // Clients have no coat of their own yet: the swatch stays neutral.
    coat: "",
    href: `/clients/${client.id}`,
    status: client.status,
    bots: bots[client.id]?.items.map((bot) => bot.name) ?? [],
    botsMore: Math.max(0, (bots[client.id]?.total ?? 0) - (bots[client.id]?.items.length ?? 0)),
    users: number.format(userCounts[client.id] ?? 0),
    conversations30d: count(activityOf(recent, client.id)),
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
        // Only with errors: the template demotes its empty-state button as soon as a finding is set (ErrorsFinding's note).
        finding={
          errors !== null && errors.count > 0 ? (
            <ErrorsFinding
              count={errors.count}
              text={recentErrorsText(locale, m.activity.finding, errors)}
              label={m.activity.finding.label}
              action={m.activity.finding.action}
              href={activityHref({ tab: "events", level: "error" })}
            />
          ) : undefined
        }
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