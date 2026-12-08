import { and, count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Executor } from "@/platform/db/client";
import { afterCursor, cursorAt, pageLimitSchema, toPage, type Page } from "@/platform/db/cursor";
import { safeErrorCode } from "@/platform/db/errors";

import { codeSchema, idRecordSchema, idSchema, parseRecord, type IdRecord } from "./codes";
import { pltEvents } from "./schema";

export type EventLevel = "info" | "warn" | "error";

const levelSchema = z.enum(["info", "warn", "error"]);

const recordSchema = z.strictObject({
  level: levelSchema,
  code: codeSchema,
  clientId: idSchema.optional(),
  subjectType: codeSchema.optional(),
  subjectId: idSchema.optional(),
  data: idRecordSchema.optional(),
});

export type EventInput = z.input<typeof recordSchema>;

const listSchema = z.strictObject({
  level: levelSchema.optional(),
  code: codeSchema.optional(),
  clientId: idSchema.optional(),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
});

export type ListEventsInput = z.input<typeof listSchema>;

export interface EventEntry {
  id: number;
  at: Date;
  level: EventLevel;
  code: string;
  clientId: string | null;
  subjectType: string | null;
  subjectId: string | null;
  data: IdRecord;
}

/**
 * Records an event. Invalid input throws (a programming error); a failed write
 * is logged and returns false, so logging never breaks the caller's flow.
 * Given a transaction, the event commits or rolls back with it; the insert runs
 * in a savepoint so its own failure does not abort the caller's transaction.
 */
export async function record(input: EventInput, db?: Executor): Promise<boolean> {
  const event = parseRecord(recordSchema, input, "event");
  try {
    await (db ?? getDb()).transaction((tx) => tx.insert(pltEvents).values({ ...event, data: event.data ?? {} }));
    return true;
  } catch (error) {
    console.error(`Could not record event ${event.code}: ${safeErrorCode(error)}`);
    return false;
  }
}

/**
 * Events newest first, filtered by level, code and client. Admin-only read: it
 * takes no Scope by design, so client-facing surfaces must never call it.
 */
export async function listEvents(input: ListEventsInput, db: Executor = getDb()): Promise<Page<EventEntry>> {
  const { level, code, clientId, cursor, limit } = parseRecord(listSchema, input, "event query");
  const filter = and(
    level ? eq(pltEvents.level, level) : undefined,
    code ? eq(pltEvents.code, code) : undefined,
    clientId ? eq(pltEvents.clientId, clientId) : undefined,
  );
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({
        id: pltEvents.id,
        at: pltEvents.at,
        level: pltEvents.level,
        code: pltEvents.code,
        clientId: pltEvents.clientId,
        subjectType: pltEvents.subjectType,
        subjectId: pltEvents.subjectId,
        data: pltEvents.data,
        cursorAt: cursorAt(pltEvents.at),
      })
      .from(pltEvents)
      .where(and(filter, afterCursor(pltEvents.at, pltEvents.id, cursor)))
      .orderBy(desc(pltEvents.at), desc(pltEvents.id))
      .limit(limit + 1),
    db.select({ total: count() }).from(pltEvents).where(filter),
  ]);
  return toPage(rows, limit, totalRow?.total ?? 0, (row) => ({
    id: row.id,
    at: row.at,
    level: row.level,
    code: row.code,
    clientId: row.clientId,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    data: row.data,
  }));
}

/** Deletes events older than the 12-month retention (decision 0004). Returns how many. */
export async function purgeExpiredEvents(db: Executor = getDb()): Promise<number> {
  const result = await db.delete(pltEvents).where(sql`${pltEvents.at} < now() - interval '12 months'`);
  return result.count;
}