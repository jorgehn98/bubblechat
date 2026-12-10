import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Executor } from "@/platform/db/client";
import { afterCursor, cappedCount, cursorAt, isNumericId, pageLimitSchema, totalCapSchema, toPage, type CappedPage } from "@/platform/db/cursor";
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

// A core's name: the part of a code before its first dot.
const codePrefixSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, "must be a core name (a-z, 0-9, _)");

const listSchema = z.strictObject({
  level: levelSchema.optional(),
  code: codeSchema.optional(),
  codePrefix: codePrefixSchema.optional(),
  clientId: idSchema.optional(),
  /** From this instant, included. */
  from: z.date().optional(),
  /** Up to this instant, excluded. */
  to: z.date().optional(),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
  /** Where `total` stops counting: 10 000 unless a test lowers it. */
  totalCap: totalCapSchema,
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
 * Events newest first, filtered by level, code, core (`codePrefix`: `knowledge` keeps `knowledge.*`),
 * client and a range of dates. `total` counts up to 10 000 of them (`totalCapped`). Admin-only read:
 * it takes no Scope by design, so client-facing surfaces must never call it.
 *
 * The cursor is only a position in `at desc, id desc` order and carries no filter: replayed under another
 * filter it resumes after that position, and it shows nothing the new filter would not.
 */
export async function listEvents(input: ListEventsInput, db: Executor = getDb()): Promise<CappedPage<EventEntry>> {
  const { level, code, codePrefix, clientId, from, to, cursor, limit, totalCap } = parseRecord(listSchema, input, "event query");
  const filter = and(
    level ? eq(pltEvents.level, level) : undefined,
    code ? eq(pltEvents.code, code) : undefined,
    // starts_with, not LIKE: the underscore a prefix may hold is a wildcard there.
    codePrefix ? sql`starts_with(${pltEvents.code}, ${`${codePrefix}.`})` : undefined,
    clientId ? eq(pltEvents.clientId, clientId) : undefined,
    from ? gte(pltEvents.at, from) : undefined,
    to ? lt(pltEvents.at, to) : undefined,
  );
  const [rows, { total, totalCapped }] = await Promise.all([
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
      .where(and(filter, afterCursor(pltEvents.at, pltEvents.id, cursor, undefined, isNumericId)))
      .orderBy(desc(pltEvents.at), desc(pltEvents.id))
      .limit(limit + 1),
    cappedCount(db, pltEvents, filter, totalCap),
  ]);
  const page = toPage(rows, limit, total, (row) => ({
    id: row.id,
    at: row.at,
    level: row.level,
    code: row.code,
    clientId: row.clientId,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    data: row.data,
  }));
  return { ...page, totalCapped };
}

const countErrorsSchema = z.strictObject({ cap: z.number().int().min(1).max(1000).optional() });

/**
 * How many errors the last 24 hours hold, up to `cap` (100 by default): `more` says there are others.
 * It never reads more than `cap + 1` matching rows, however many errors there are. The window runs on
 * the database's clock, like the timestamps themselves. Admin-only, like the other reads.
 */
export async function countRecentErrors(
  input: z.input<typeof countErrorsSchema> = {},
  db: Executor = getDb(),
): Promise<{ count: number; more: boolean }> {
  const { cap = 100 } = parseRecord(countErrorsSchema, input, "error count");
  const recent = and(eq(pltEvents.level, "error"), sql`${pltEvents.at} >= now() - interval '24 hours'`);
  const { total, totalCapped } = await cappedCount(db, pltEvents, recent, cap);
  return { count: total, more: totalCapped };
}

/** Deletes events older than the 12-month retention (decision 0004). Returns how many. */
export async function purgeExpiredEvents(db: Executor = getDb()): Promise<number> {
  const result = await db.delete(pltEvents).where(sql`${pltEvents.at} < now() - interval '12 months'`);
  return result.count;
}