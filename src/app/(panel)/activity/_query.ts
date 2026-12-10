import type { EventLevel } from "@/platform/events";
import { coreLabel, subjectTypeLabel } from "@/platform/i18n";

import { first } from "../_params";
import { dayParam, idParam } from "../conversations/_view";

export type Tab = "events" | "changes";

export const LEVELS: readonly EventLevel[] = ["info", "warn", "error"];
export const ACTOR_TYPES = ["admin", "user", "system"] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

/**
 * What an activity URL carries: the tab, its filters and the cursor. Ids, codes and days only: nothing a
 * person typed. The filters of the other tab are dropped, so a link between tabs never carries a stale one.
 */
export interface ActivityQuery {
  tab: Tab;
  client?: string;
  from?: string;
  to?: string;
  cursor?: string;
  /** Events. */
  level?: EventLevel;
  core?: string;
  /** Changes. */
  actorType?: ActorType;
  actor?: string;
  subjectType?: string;
}

type Params = Partial<Record<string, string | string[]>>;

const MAX_CURSOR_CHARS = 512;

const oneOf = <T extends string>(allowed: readonly T[], value: string | undefined): T | undefined =>
  allowed.find((candidate) => candidate === value);

/** A value of the URL that the label catalogue knows (a core or a type of subject), else undefined. */
const known = (label: (locale: "es", value: string) => string | null, value: string | undefined): string | undefined =>
  value !== undefined && label("es", value) !== null ? value : undefined;

/** The filters of a request, each one validated; anything else is dropped, never echoed. */
export function readQuery(params: Params): ActivityQuery {
  const common = {
    client: idParam(first(params.client)),
    from: dayParam(first(params.from)),
    to: dayParam(first(params.to)),
    cursor: first(params.cursor)?.trim().slice(0, MAX_CURSOR_CHARS) || undefined,
  };
  if (first(params.tab) === "changes") {
    return {
      tab: "changes",
      ...common,
      actorType: oneOf(ACTOR_TYPES, first(params.actorType)),
      actor: idParam(first(params.actor)),
      subjectType: known(subjectTypeLabel, first(params.subjectType)),
    };
  }
  return { tab: "events", ...common, level: oneOf(LEVELS, first(params.level)), core: known(coreLabel, first(params.core)) };
}

const KEYS: Record<Tab, readonly (keyof ActivityQuery)[]> = {
  events: ["client", "level", "core", "from", "to"],
  changes: ["client", "actorType", "actor", "subjectType", "from", "to"],
};

/** The filters that are set, by their query names: what the filter form carries. */
export function filterValues(query: ActivityQuery): Record<string, string> {
  const values: Record<string, string> = {};
  for (const key of KEYS[query.tab]) {
    const value = query[key];
    if (value) values[key] = value;
  }
  return values;
}

/** `/activity` with the query's tab, filters and cursor; the default tab and empty values are left out of the URL. */
export function activityHref(query: ActivityQuery): string {
  const params = new URLSearchParams(query.tab === "changes" ? { tab: "changes" } : {});
  for (const [key, value] of Object.entries(filterValues(query))) params.set(key, value);
  if (query.cursor) params.set("cursor", query.cursor);
  const search = params.toString();
  return search ? `/activity?${search}` : "/activity";
}

const DAY_MS = 86_400_000;

/** The reads' range: `from` is the start of its day and `to` a day that counts, so the read's exclusive limit is the next day's start (UTC). */
export function rangeOf(query: Pick<ActivityQuery, "from" | "to">): { from?: Date; to?: Date } {
  return {
    from: query.from === undefined ? undefined : new Date(Date.parse(`${query.from}T00:00:00Z`)),
    to: query.to === undefined ? undefined : new Date(Date.parse(`${query.to}T00:00:00Z`) + DAY_MS),
  };
}