import type { AuditEntry } from "@/platform/audit";
import { isUuid } from "@/platform/domain";
import type { EventEntry, EventLevel, IdRecord } from "@/platform/events";
import { auditActionLabel, eventLabel, subjectTypeLabel, type Locale, type Messages } from "@/platform/i18n";

import { activityHref } from "./_query";
import { subjectHref } from "./_subject";

/** A client of a row: its name when known, else its id. */
export interface ClientView {
  text: string;
  /** The text is the id, which reads in mono. */
  isId: boolean;
  href?: string;
}

export interface SubjectView {
  typeLabel: string;
  id: string;
  href?: string;
}

export interface EventRow {
  id: number;
  at: string;
  level: EventLevel;
  levelLabel: string;
  /** The event's label; the code alone when it has none. */
  label: string | null;
  code: string;
  client: ClientView | null;
  subject: SubjectView | null;
  /** `key=value` pairs, in the order the event holds them. */
  data: string[];
}

export interface ChangeRow {
  id: number;
  at: string;
  actor: { text: string; /** Shown under the name: the id of a system actor or of a deleted user. */ id?: string; href: string };
  label: string | null;
  code: string;
  client: ClientView | null;
  subject: SubjectView;
  fields: string[];
}

export interface RowContext {
  locale: Locale;
  texts: Messages["activity"];
  /** Names of the clients of the page, by id; a client missing from it shows its id. */
  clients: Readonly<Record<string, string>>;
}

/** The time of a row in UTC, as the day filters count. */
export const timeFormat = (locale: Locale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" });

function clientView(ctx: RowContext, clientId: string | null): ClientView | null {
  if (clientId === null) return null;
  const name = Object.hasOwn(ctx.clients, clientId) ? ctx.clients[clientId] : undefined;
  // No link without a name: a client that did not resolve does not exist (or could not be read), and its page would be a 404.
  return { text: name ?? clientId, isId: name === undefined, href: name !== undefined && isUuid(clientId) ? `/clients/${clientId}` : undefined };
}

function subjectView(ctx: RowContext, type: string, id: string, data?: IdRecord, linked = true): SubjectView {
  return { typeLabel: subjectTypeLabel(ctx.locale, type) ?? type, id, href: linked ? (subjectHref(type, id, data) ?? undefined) : undefined };
}

/** A change that deletes its subject (`conversation.delete`, `knowledge.delete_document`): the subject's page is gone, so it is not linked. */
export const isDeletion = (action: string): boolean => /\.delete/.test(action);

export const dataPairs = (data: IdRecord): string[] => Object.entries(data).map(([key, value]) => `${key}=${String(value)}`);

export function eventRows(entries: readonly EventEntry[], ctx: RowContext): EventRow[] {
  const time = timeFormat(ctx.locale);
  return entries.map((entry) => ({
    id: entry.id,
    at: time.format(entry.at),
    level: entry.level,
    levelLabel: ctx.texts.levels[entry.level],
    label: eventLabel(ctx.locale, entry.code),
    code: entry.code,
    client: clientView(ctx, entry.clientId),
    subject:
      entry.subjectType === null || entry.subjectId === null ? null : subjectView(ctx, entry.subjectType, entry.subjectId, entry.data),
    data: dataPairs(entry.data),
  }));
}

/**
 * Rows of the change log. `users` holds the names `access.userNames` found, or null when that read failed:
 * then a user shows by its id, and is not called deleted.
 */
export function changeRows(
  entries: readonly AuditEntry[],
  ctx: RowContext,
  users: ReadonlyMap<string, string> | null,
  /** Where the table of this page's tab filters by actor: the page's own filters, changed only in `actor`. */
  actorHref: (actorId: string) => string,
): ChangeRow[] {
  const time = timeFormat(ctx.locale);
  return entries.map((entry) => {
    const { type, id } = entry.actor;
    const href = actorHref(id);
    let actor: ChangeRow["actor"];
    if (type === "system") actor = { text: ctx.texts.system, id, href };
    else if (users === null) actor = { text: id, href };
    else {
      const name = users.get(id);
      actor = name === undefined ? { text: ctx.texts.deletedUser, id, href } : { text: name, href };
    }
    return {
      id: entry.id,
      at: time.format(entry.at),
      actor,
      label: auditActionLabel(ctx.locale, entry.change.action),
      code: entry.change.action,
      client: clientView(ctx, entry.subject.clientId),
      subject: subjectView(ctx, entry.subject.type, entry.subject.id, undefined, !isDeletion(entry.change.action)),
      fields: entry.change.fields,
    };
  });
}

/** The link of an actor's name in the change log: the page's tab and filters with that actor, from the first page. */
export const actorFilterHref = (query: Parameters<typeof activityHref>[0]) => (actorId: string) =>
  activityHref({ ...query, actor: actorId, cursor: undefined });