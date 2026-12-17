import type { Metadata } from "next";

import { getLocale } from "@/app/_chrome/chrome";
import { userNames } from "@/cores/access";
import { alertSummaries } from "@/cores/alerts";
import { getClients, listClients, type Client } from "@/cores/clients";
import { listAudit } from "@/platform/audit";
import { isUuid } from "@/platform/domain";
import { InvalidCursorError, safeErrorCode, type CappedPage, type Page } from "@/platform/db";
import { listEvents } from "@/platform/events";
import { dictionary, eventCores, subjectTypes } from "@/platform/i18n";
import { ActivityTemplate } from "@/ui/templates/activity/ActivityTemplate";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../_auth/access";
import { type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { ACTOR_TYPES, activityHref, filterValues, rangeOf, readQuery, type ActivityQuery } from "./_query";
import { actorFilterHref, changeRows, eventRows, type RowContext } from "./_rows";

type Option = { value: string; label: string };

/** The "all" option first, which is the empty value of a select. */
const withAll = (all: string, options: Option[]): Option[] => [{ value: "", label: all }, ...options];

const PAGE_SIZE = 25;
/** The most clients the filter lists: the core's page limit. */
const CLIENT_OPTIONS = 100;

/**
 * One page of a read. A cursor that does not decode (edited, or garbage) or that leaves no rows starts again from
 * the first page, and is not echoed back. Null when the read failed, which the page shows as its error state; only the
 * error's code is logged.
 */
async function pageOf<T>(
  read: (cursor: string | undefined) => Promise<CappedPage<T>>,
  cursor: string | undefined,
): Promise<{ page: CappedPage<T>; cursor: string | undefined } | null> {
  try {
    try {
      const page = await read(cursor);
      // A cursor past the last row (rows purged since, or an old link) shows nothing and no way out: start again.
      if (page.items.length === 0 && cursor !== undefined) return { page: await read(undefined), cursor: undefined };
      return { page, cursor };
    } catch (error) {
      if (!(error instanceof InvalidCursorError)) throw error;
      return { page: await read(undefined), cursor: undefined };
    }
  } catch (error) {
    console.error(`Reading the activity failed: ${safeErrorCode(error)}`);
    return null;
  }
}

/** A read that only adds names: when it fails the page shows ids instead of failing, and logs which read and its code. */
async function cosmetic<T>(what: string, read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch (error) {
    console.error(`Reading ${what} for the activity failed: ${safeErrorCode(error)}`);
    return fallback;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.activity.title };
}

/** Admin only: a client user asking for it gets a 404. Events and changes hold ids and codes, never text of a conversation. */
export default async function ActivityPage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireAdmin();
  const requested = readQuery(await searchParams);
  const { scope } = signed;
  const locale = await getLocale();
  const a = dictionary(locale).activity;
  const range = rangeOf(requested);

  const events =
    requested.tab === "events"
      ? await pageOf(
          (cursor) =>
            listEvents({ level: requested.level, codePrefix: requested.core, clientId: requested.client, ...range, cursor, limit: PAGE_SIZE }),
          requested.cursor,
        )
      : null;
  const changes =
    requested.tab === "changes"
      ? await pageOf(
          (cursor) =>
            listAudit({
              clientId: requested.client,
              actorType: requested.actorType,
              actorId: requested.actor,
              subjectType: requested.subjectType,
              ...range,
              cursor,
              limit: PAGE_SIZE,
            }),
          requested.cursor,
        )
      : null;
  const loaded = events ?? changes;
  const query: ActivityQuery = { ...requested, cursor: loaded?.cursor };
  const failed = loaded === null;

  // Names for the rows' clients (events); the change log has no client column, so it only needs the filtered one.
  const clientIds =
    query.tab === "changes"
      ? query.client === undefined
        ? []
        : [query.client]
      : [...new Set((events?.page.items ?? []).map((entry) => entry.clientId))].filter((id): id is string => id !== null);
  const actorIds = [
    ...new Set([
      ...(changes?.page.items ?? []).filter((entry) => entry.actor.type !== "system").map((entry) => entry.actor.id),
      ...(query.actor === undefined ? [] : [query.actor]),
    ]),
    // userNames refuses an id longer than a uuid. System actors are left out above; their ids may be a word
    // or a uuid (a system actor records an ingest key id).
  ].filter(isUuid);
  // The title and source of the page's alerts, in one read; the log itself holds only their ids.
  const alertIds = [
    ...new Set((events?.page.items ?? []).flatMap((entry) => (entry.subjectType === "alert" && entry.subjectId !== null ? [entry.subjectId] : []))),
  ].filter(isUuid);
  const [clientNames, clientList, users, alerts] = await Promise.all([
    cosmetic<Record<string, Client>>("client names", () => getClients(scope, { ids: clientIds }), {}),
    cosmetic<Page<Client> | null>("the client list", () => listClients(scope, { status: "all", limit: CLIENT_OPTIONS }), null),
    // A failed read is null: the rows then show ids and do not call anyone deleted.
    actorIds.length === 0
      ? new Map<string, string>()
      : cosmetic<Map<string, string> | null>("user names", async () => new Map((await userNames(scope, actorIds)).map((user) => [user.id, user.name])), null),
    // A failed read is null: the rows then show the alerts' ids and do not call them deleted.
    alertIds.length === 0
      ? {}
      : cosmetic<Record<string, { source: string; title: string }> | null>("alert titles", () => alertSummaries(scope, alertIds), null),
  ]);

  const ctx: RowContext = {
    locale,
    clients: Object.fromEntries(Object.entries(clientNames).map(([id, client]) => [id, client.name])),
    alerts: alerts === null ? null : { found: alerts, deleted: a.alerts.deleted },
  };
  const f = a.filters;
  const clientOptions = withAll(
    f.allClients,
    (clientList?.items ?? []).map((client) => ({ value: client.id, label: client.name })).toSorted((x, y) => x.label.localeCompare(y.label, locale)),
  );
  // A client from the URL that the list does not hold (more than a page of clients) stays selectable.
  if (query.client !== undefined && !clientOptions.some((option) => option.value === query.client)) {
    clientOptions.push({ value: query.client, label: ctx.clients[query.client] ?? fill(f.unknownClient, { id: query.client }) });
  }
  const client = { options: clientOptions, value: query.client ?? "" };
  const filtered = Object.keys(filterValues(query)).length > 0;
  const path = activityHref(query);
  const number = new Intl.NumberFormat(locale);
  const page = loaded?.page;
  const rowCount = page?.items.length ?? 0;

  const common = {
    hrefs: { events: activityHref({ tab: "events" }), changes: activityHref({ tab: "changes" }) },
    filterAction: "/activity",
    filtered,
    clearFiltersHref: activityHref({ tab: query.tab }),
    // Always with its count: a cursor does not know the page number, but the total says how much there is.
    pagination: page
      ? {
          label: a.pages.label,
          status: fill(page.totalCapped ? a.pages.statusCapped : a.pages.status, { count: number.format(rowCount), total: number.format(page.total) }),
          previous: { label: a.pages.previous, href: query.cursor ? activityHref({ ...query, cursor: undefined }) : undefined },
          next: { label: a.pages.next, href: page.nextCursor ? activityHref({ ...query, cursor: page.nextCursor }) : undefined },
        }
      : undefined,
    error: failed ? { retryHref: path } : undefined,
    texts: a,
  };

  return (
    <PanelShell signed={signed} section="activity" path={path}>
      {query.tab === "events" ? (
        <ActivityTemplate
          {...common}
          tab="events"
          rows={eventRows(events?.page.items ?? [], ctx)}
          filters={{
            level: query.level ?? "",
            client,
            core: { options: withAll(f.allCores, eventCores(locale)), value: query.core ?? "" },
            from: query.from,
            to: query.to,
          }}
        />
      ) : (
        <ActivityTemplate
          {...common}
          tab="changes"
          hidden={{ tab: "changes", ...(query.actor === undefined ? {} : { actor: query.actor }) }}
          rows={changeRows(changes?.page.items ?? [], ctx, users, actorFilterHref(query))}
          filters={{
            client,
            actor: {
              name: "actorType",
              options: withAll(f.allActorTypes, ACTOR_TYPES.map((type) => ({ value: type, label: a.actorTypes[type] }))),
              value: query.actorType ?? "",
            },
            actorChip:
              query.actor === undefined
                ? undefined
                : {
                    text: fill(f.actorChip, { name: users?.get(query.actor) ?? query.actor }),
                    removeLabel: f.removeActor,
                    removeHref: activityHref({ ...query, actor: undefined, cursor: undefined }),
                  },
            subjectType: { options: withAll(f.allSubjectTypes, subjectTypes(locale)), value: query.subjectType ?? "" },
            from: query.from,
            to: query.to,
          }}
        />
      )}
    </PanelShell>
  );
}
