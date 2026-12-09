import { getLocale } from "@/app/_chrome/chrome";
import { userNames } from "@/cores/access";
import { getClients, listClients, type Client } from "@/cores/clients";
import { listAudit } from "@/platform/audit";
import { isUuid } from "@/platform/domain";
import { InvalidCursorError, safeErrorCode, type Page } from "@/platform/db";
import { listEvents } from "@/platform/events";
import { dictionary, eventCores, plural, subjectTypes } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../_auth/access";
import { type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { ActivityScreen, type FilterField } from "./ActivityScreen";
import { ACTOR_TYPES, activityHref, filterValues, LEVELS, rangeOf, readQuery, type ActivityQuery } from "./_query";
import { actorFilterHref, changeRows, eventRows, type RowContext } from "./_rows";

const PAGE_SIZE = 25;
/** The most clients the filter lists: the core's page limit. */
const CLIENT_OPTIONS = 100;

/**
 * One page of a read. A cursor that does not decode (edited, or garbage) or that leaves no rows starts again from
 * the first page, and is not echoed back. Null when the read failed, which the page shows as its error state; only the
 * error's code is logged.
 */
async function pageOf<T>(
  read: (cursor: string | undefined) => Promise<Page<T>>,
  cursor: string | undefined,
): Promise<{ page: Page<T>; cursor: string | undefined } | null> {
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

/** A select of the filter form: "all" first, which is the empty value. */
const select = (name: string, label: string, value: string | undefined, all: string, options: Array<{ value: string; label: string }>): FilterField => ({
  name,
  label,
  value: value ?? "",
  options: [{ value: "", label: all }, ...options],
});

/** A read that only adds names: when it fails the page shows ids instead of failing, and logs which read and its code. */
async function cosmetic<T>(what: string, read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch (error) {
    console.error(`Reading ${what} for the activity failed: ${safeErrorCode(error)}`);
    return fallback;
  }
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
              subjectType: requested.subject,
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

  const entries = events?.page.items ?? changes?.page.items ?? [];
  const clientIds = [...new Set(entries.flatMap((entry) => ("clientId" in entry ? [entry.clientId] : [entry.subject.clientId])))].filter(
    (id): id is string => id !== null,
  );
  const actorIds = [
    ...new Set([
      ...(changes?.page.items ?? []).filter((entry) => entry.actor.type !== "system").map((entry) => entry.actor.id),
      ...(query.actor === undefined ? [] : [query.actor]),
    ]),
    // userNames refuses an id longer than a uuid; only uuids name a user anyway (a system actor's id is a word).
  ].filter(isUuid);
  const [clientNames, clientList, users] = await Promise.all([
    cosmetic<Record<string, Client>>("client names", () => getClients(scope, { ids: clientIds }), {}),
    cosmetic<Page<Client> | null>("the client list", () => listClients(scope, { status: "all", limit: CLIENT_OPTIONS }), null),
    // A failed read is null: the rows then show ids and do not call anyone deleted.
    actorIds.length === 0
      ? new Map<string, string>()
      : cosmetic<Map<string, string> | null>("user names", async () => new Map((await userNames(scope, actorIds)).map((user) => [user.id, user.name])), null),
  ]);

  const ctx: RowContext = {
    locale,
    texts: a,
    clients: Object.fromEntries(Object.entries(clientNames).map(([id, client]) => [id, client.name])),
  };
  const f = a.filters;
  const clientOptions = [
    { value: "", label: f.allClients },
    ...(clientList?.items ?? []).map((client) => ({ value: client.id, label: client.name })).toSorted((x, y) => x.label.localeCompare(y.label, locale)),
  ];
  // A client from the URL that the list does not hold (more than a page of clients) stays selectable.
  if (query.client !== undefined && !clientOptions.some((option) => option.value === query.client)) {
    clientOptions.push({ value: query.client, label: ctx.clients[query.client] ?? fill(f.unknownClient, { id: query.client }) });
  }
  const days: FilterField[] = [
    { name: "from", label: f.from, value: query.from ?? "" },
    { name: "to", label: f.to, value: query.to ?? "" },
  ];
  const fields: FilterField[] =
    query.tab === "events"
      ? [
          select("level", f.level, query.level, f.allLevels, LEVELS.map((level) => ({ value: level, label: a.levels[level] }))),
          { name: "client", label: f.client, value: query.client ?? "", options: clientOptions },
          select("core", f.core, query.core, f.allCores, eventCores(locale)),
          ...days,
        ]
      : [
          { name: "client", label: f.client, value: query.client ?? "", options: clientOptions },
          select("actorType", f.actorType, query.actorType, f.allActorTypes, ACTOR_TYPES.map((type) => ({ value: type, label: a.actorTypes[type] }))),
          select("subject", f.subjectType, query.subject, f.allSubjectTypes, subjectTypes(locale)),
          ...days,
        ];
  const filtered = Object.keys(filterValues(query)).length > 0;
  const firstPage = activityHref({ ...query, cursor: undefined });
  const path = activityHref(query);
  const number = new Intl.NumberFormat(locale);

  const table =
    query.tab === "events"
      ? { kind: "events" as const, rows: eventRows(events?.page.items ?? [], ctx) }
      : { kind: "changes" as const, rows: changeRows(changes?.page.items ?? [], ctx, users, actorFilterHref(query)) };
  const page = loaded?.page;

  return (
    <PanelShell signed={signed} section="activity" path={path}>
      <ActivityScreen
        texts={a}
        tabs={(["events", "changes"] as const).map((tab) => ({ href: activityHref({ tab }), label: a.tabs[tab], current: tab === query.tab }))}
        filters={{
          action: "/activity",
          hidden: {
            ...(query.tab === "changes" ? { tab: "changes" } : {}),
            ...(query.actor === undefined ? {} : { actor: query.actor }),
          },
          fields,
          actor:
            query.tab === "changes" && query.actor !== undefined
              ? { text: fill(f.actorChip, { name: users?.get(query.actor) ?? query.actor }), removeHref: activityHref({ ...query, actor: undefined, cursor: undefined }) }
              : undefined,
          clearHref: filtered ? activityHref({ tab: query.tab }) : undefined,
        }}
        table={table}
        meta={page ? plural(locale, a[query.tab].count, page.total) : undefined}
        pagination={
          page && (query.cursor || page.nextCursor)
            ? {
                label: a.pages.label,
                status: fill(a.pages.status, { count: number.format(table.rows.length), total: number.format(page.total) }),
                previous: { label: a.pages.previous, href: query.cursor ? firstPage : undefined },
                next: { label: a.pages.next, href: page.nextCursor ? activityHref({ ...query, cursor: page.nextCursor }) : undefined },
              }
            : undefined
        }
        error={failed ? { retryHref: path } : undefined}
      />
    </PanelShell>
  );
}