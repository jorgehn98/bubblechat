import type { LeadFilters } from "@/cores/leads";
import type { Scope } from "@/platform/domain";

import { first } from "../_params";
import { dayParam, idParam } from "../conversations/_view";

/** What a contacts URL carries: ids, days and a delivery state, never text a visitor typed. */
export type ContactsQuery = {
  bot?: string;
  appearance?: string;
  from?: string;
  to?: string;
  delivery?: NonNullable<LeadFilters["delivery"]>;
  cursor?: string;
};

type Params = Partial<Record<string, string | string[]>>;

// A client user cannot act on a failing webhook, so it cannot filter by pending or failed: it filters by "delivered or not".
const DELIVERY: Record<Scope["kind"], readonly NonNullable<ContactsQuery["delivery"]>[]> = {
  admin: ["none", "pending", "delivered", "failed"],
  client: ["delivered", "undelivered"],
};

const MAX_CURSOR_CHARS = 512;
const DAY_MS = 86_400_000;

/** The filters of a request, each one validated; anything else is dropped, never echoed. */
export function readQuery(params: Params, kind: Scope["kind"]): ContactsQuery {
  const delivery = first(params.delivery);
  return {
    bot: idParam(first(params.bot)),
    appearance: idParam(first(params.appearance)),
    from: dayParam(first(params.from)),
    to: dayParam(first(params.to)),
    delivery: DELIVERY[kind].find((state) => state === delivery),
    cursor: first(params.cursor)?.trim().slice(0, MAX_CURSOR_CHARS) || undefined,
  };
}

/** The core's filters. The form's "to" is a day that counts, and the core's is exclusive: it is the next day's start (UTC, like the dates the list shows). */
export function filtersOf(query: ContactsQuery): LeadFilters {
  return {
    botId: query.bot,
    appearanceId: query.appearance,
    delivery: query.delivery,
    from: query.from,
    to: query.to === undefined ? undefined : new Date(Date.parse(`${query.to}T00:00:00Z`) + DAY_MS),
  };
}

/** The filters that are set, by their query names: what the filter form and the export form carry. */
export function filterValues(query: ContactsQuery): Record<string, string> {
  const values: Record<string, string> = {};
  for (const key of ["bot", "appearance", "from", "to", "delivery"] as const) {
    const value = query[key];
    if (value) values[key] = value;
  }
  return values;
}

/** `base` with the query's filters and cursor; empty values are left out of the URL. */
export function contactsHref(base: string, query: ContactsQuery): string {
  const params = new URLSearchParams(filterValues(query));
  if (query.cursor) params.set("cursor", query.cursor);
  const search = params.toString();
  return search ? `${base}?${search}` : base;
}
