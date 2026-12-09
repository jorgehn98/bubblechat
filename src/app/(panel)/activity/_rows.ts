import type { AuditEntry } from "@/platform/audit";
import { isUuid } from "@/platform/domain";
import type { EventEntry, IdRecord } from "@/platform/events";
import { auditActionLabel, eventLabel, subjectTypeLabel, type Locale } from "@/platform/i18n";
import type { ActivitySubject, ChangeRow, EventRow } from "@/ui/templates/activity/ActivityTemplate";

import { activityHref } from "./_query";
import { subjectHref } from "./_subject";

export interface RowContext {
  locale: Locale;
  /** Names of the clients of the page, by id; a client missing from it shows its id, without a link. */
  clients: Readonly<Record<string, string>>;
}

/** The time of a row in UTC, as the day filters count. */
export const timeFormat = (locale: Locale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" });

/** The client of a row: its name and page when known; else its id as text, because an unresolved client's page would be a 404. */
function clientOf(ctx: RowContext, clientId: string | null): Pick<EventRow, "client" | "clientHref"> {
  if (clientId === null) return {};
  const name = Object.hasOwn(ctx.clients, clientId) ? ctx.clients[clientId] : undefined;
  if (name === undefined || !isUuid(clientId)) return { client: name ?? clientId };
  return { client: name, clientHref: `/clients/${clientId}` };
}

function subjectOf(ctx: RowContext, type: string, id: string, data?: IdRecord, linked = true): ActivitySubject {
  return { type: subjectTypeLabel(ctx.locale, type) ?? type, id, href: linked ? (subjectHref(type, id, data) ?? undefined) : undefined };
}

/** A change that deletes its subject (`conversation.delete`, `knowledge.delete_document`, `privacy.erase`): the subject's page is gone, so it is not linked. */
export const isDeletion = (action: string): boolean => /\.(delete|erase)/.test(action);

export const dataPairs = (data: IdRecord): Array<{ key: string; value: string }> =>
  Object.entries(data).map(([key, value]) => ({ key, value: String(value) }));

export function eventRows(entries: readonly EventEntry[], ctx: RowContext): EventRow[] {
  const time = timeFormat(ctx.locale);
  return entries.map((entry) => ({
    id: String(entry.id),
    time: time.format(entry.at),
    dateTime: entry.at.toISOString(),
    level: entry.level,
    // The raw code again when the catalogue has no label: the template then shows it once.
    label: eventLabel(ctx.locale, entry.code) ?? entry.code,
    code: entry.code,
    ...clientOf(ctx, entry.clientId),
    subject:
      entry.subjectType === null || entry.subjectId === null ? undefined : subjectOf(ctx, entry.subjectType, entry.subjectId, entry.data),
    data: dataPairs(entry.data),
  }));
}

/**
 * Rows of the change log. `users` holds the names `access.userNames` found, or null when that read failed:
 * then a user shows by its id, and is not called deleted. `actorHref` is where an actor's name leads.
 */
export function changeRows(
  entries: readonly AuditEntry[],
  ctx: RowContext,
  users: ReadonlyMap<string, string> | null,
  actorHref: (actorId: string) => string,
): ChangeRow[] {
  const time = timeFormat(ctx.locale);
  return entries.map((entry) => {
    const { type, id } = entry.actor;
    const href = actorHref(id);
    let actor: ChangeRow["actor"];
    if (type === "system") actor = { kind: "system", id, href };
    else if (users === null) actor = { kind: "user", name: id, href };
    else {
      const name = users.get(id);
      actor = name === undefined ? { kind: "deleted", id, href } : { kind: "user", name, href };
    }
    return {
      id: String(entry.id),
      time: time.format(entry.at),
      dateTime: entry.at.toISOString(),
      actor,
      label: auditActionLabel(ctx.locale, entry.change.action) ?? entry.change.action,
      code: entry.change.action,
      subject: subjectOf(ctx, entry.subject.type, entry.subject.id, undefined, !isDeletion(entry.change.action)),
      fields: entry.change.fields,
      hostsAdded: entry.change.hostsAdded,
      hostsRemoved: entry.change.hostsRemoved,
    };
  });
}

/** The link of an actor's name in the change log: the page's tab and filters with that actor, from the first page. */
export const actorFilterHref = (query: Parameters<typeof activityHref>[0]) => (actorId: string) =>
  activityHref({ ...query, actor: actorId, cursor: undefined });