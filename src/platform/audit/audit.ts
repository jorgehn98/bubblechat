import { and, desc, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Executor } from "@/platform/db/client";
import { afterCursor, cappedCount, cursorAt, isNumericId, pageLimitSchema, totalCapSchema, toPage, type CappedPage } from "@/platform/db/cursor";
import { codeSchema, fieldNameSchema, idSchema, parseRecord } from "@/platform/events/codes";

import { pltAuditLog } from "./schema";

const actorSchema = z.strictObject({ type: z.enum(["admin", "user", "system"]), id: idSchema });
const subjectSchema = z.strictObject({ type: codeSchema, id: idSchema, clientId: idSchema.optional() });
// Host names and IP addresses: lowercase, with no scheme, path, port or credentials.
const hostsSchema = z.array(z.string().regex(/^[a-z0-9_.:-]{1,253}$/, "must be a host")).max(64).optional();
// Field names only: the values may be personal data or secrets. The one exception are the hosts the instance
// lets calls reach despite the SSRF policy: configuration, not a secret, and the trail is useless without them.
const changeSchema = z.strictObject({
  action: codeSchema,
  fields: z.array(fieldNameSchema).max(64).optional(),
  hostsAdded: hostsSchema,
  hostsRemoved: hostsSchema,
});

export type AuditActor = z.input<typeof actorSchema>;
export type AuditSubject = z.input<typeof subjectSchema>;
export type AuditChange = z.input<typeof changeSchema>;

const pageSchema = z.strictObject({ cursor: z.string().max(512).optional(), limit: pageLimitSchema });
const listSchema = pageSchema.extend({
  clientId: idSchema.optional(),
  actorType: actorSchema.shape.type.optional(),
  actorId: idSchema.optional(),
  subjectType: codeSchema.optional(),
  /** From this instant, included. */
  from: z.date().optional(),
  /** Up to this instant, excluded. */
  to: z.date().optional(),
  /** Where `total` stops counting: 10 000 unless a test lowers it. */
  totalCap: totalCapSchema,
});

export type AuditPageInput = z.input<typeof pageSchema>;
export type ListAuditInput = z.input<typeof listSchema>;

export interface AuditEntry {
  id: number;
  at: Date;
  actor: { type: AuditActor["type"]; id: string };
  subject: { type: string; id: string; clientId: string | null };
  /** `hostsAdded` and `hostsRemoved` are there only when the change added or removed some. */
  change: { action: string; fields: string[]; hostsAdded?: string[]; hostsRemoved?: string[] };
}

/**
 * Records who changed what. Unlike events, a failed write throws: a command
 * must not complete while silently losing its audit trail. Pass the command's
 * transaction so the entry commits or rolls back with the change.
 */
export async function record(
  actor: AuditActor,
  subject: AuditSubject,
  change: AuditChange,
  db: Executor = getDb(),
): Promise<void> {
  const who = parseRecord(actorSchema, actor, "audit actor");
  const what = parseRecord(subjectSchema, subject, "audit subject");
  const how = parseRecord(changeSchema, change, "audit change");
  await db.insert(pltAuditLog).values({
    actorType: who.type,
    actorId: who.id,
    subjectType: what.type,
    subjectId: what.id,
    clientId: what.clientId ?? null,
    action: how.action,
    fields: how.fields ?? [],
    hostsAdded: how.hostsAdded ?? [],
    hostsRemoved: how.hostsRemoved ?? [],
  });
}

// The reads below are admin-only: they take no Scope by design, so
// client-facing surfaces must never call them.

/** History of one subject, newest first. */
export async function auditFor(
  subject: Pick<AuditSubject, "type" | "id">,
  page: AuditPageInput,
  db: Executor = getDb(),
): Promise<CappedPage<AuditEntry>> {
  const what = parseRecord(subjectSchema.pick({ type: true, id: true }), subject, "audit subject");
  const { cursor, limit } = parseRecord(pageSchema, page, "audit query");
  return listWhere(and(eq(pltAuditLog.subjectType, what.type), eq(pltAuditLog.subjectId, what.id)), cursor, limit, db);
}

/**
 * All changes newest first, filtered by client, actor, type of subject and a range of dates. As in
 * `listEvents`, `total` stops at 10 000 (`totalCapped`) and the cursor is only a position and carries no filter.
 */
export async function listAudit(input: ListAuditInput, db: Executor = getDb()): Promise<CappedPage<AuditEntry>> {
  const { clientId, actorType, actorId, subjectType, from, to, cursor, limit, totalCap } = parseRecord(listSchema, input, "audit query");
  const filter = and(
    clientId ? eq(pltAuditLog.clientId, clientId) : undefined,
    actorType ? eq(pltAuditLog.actorType, actorType) : undefined,
    actorId ? eq(pltAuditLog.actorId, actorId) : undefined,
    subjectType ? eq(pltAuditLog.subjectType, subjectType) : undefined,
    from ? gte(pltAuditLog.at, from) : undefined,
    to ? lt(pltAuditLog.at, to) : undefined,
  );
  return listWhere(filter, cursor, limit, db, totalCap);
}

async function listWhere(
  filter: SQL | undefined,
  cursor: string | undefined,
  limit: number,
  db: Executor,
  totalCap?: number,
): Promise<CappedPage<AuditEntry>> {
  const [rows, { total, totalCapped }] = await Promise.all([
    db
      .select({
        id: pltAuditLog.id,
        at: pltAuditLog.at,
        actorType: pltAuditLog.actorType,
        actorId: pltAuditLog.actorId,
        subjectType: pltAuditLog.subjectType,
        subjectId: pltAuditLog.subjectId,
        clientId: pltAuditLog.clientId,
        action: pltAuditLog.action,
        fields: pltAuditLog.fields,
        hostsAdded: pltAuditLog.hostsAdded,
        hostsRemoved: pltAuditLog.hostsRemoved,
        cursorAt: cursorAt(pltAuditLog.at),
      })
      .from(pltAuditLog)
      .where(and(filter, afterCursor(pltAuditLog.at, pltAuditLog.id, cursor, undefined, isNumericId)))
      .orderBy(desc(pltAuditLog.at), desc(pltAuditLog.id))
      .limit(limit + 1),
    cappedCount(db, pltAuditLog, filter, totalCap),
  ]);
  const page = toPage(rows, limit, total, (row) => ({
    id: row.id,
    at: row.at,
    actor: { type: row.actorType, id: row.actorId },
    subject: { type: row.subjectType, id: row.subjectId, clientId: row.clientId },
    change: {
      action: row.action,
      fields: row.fields,
      ...(row.hostsAdded.length > 0 && { hostsAdded: row.hostsAdded }),
      ...(row.hostsRemoved.length > 0 && { hostsRemoved: row.hostsRemoved }),
    },
  }));
  return { ...page, totalCapped };
}

/** Deletes entries older than the 12-month retention (decision 0004). Returns how many. */
export async function purgeExpiredAudit(db: Executor = getDb()): Promise<number> {
  const result = await db.delete(pltAuditLog).where(sql`${pltAuditLog.at} < now() - interval '12 months'`);
  return result.count;
}