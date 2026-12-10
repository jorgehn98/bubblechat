import { count, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";

import type { Executor } from "./client";

/** One page of a read model: deterministic order, opaque cursor and the total without the cursor. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
}

/** A page of a list that grows without bound: with `totalCapped`, there are more rows than `total`. */
export interface CappedPage<T> extends Page<T> {
  totalCapped: boolean;
}

/** Where the totals of those lists stop counting. */
export const TOTAL_CAP = 10_000;

export const totalCapSchema = z.number().int().min(1).max(TOTAL_CAP).optional();

/** The rows of `table` that match, counted up to `cap`: it never reads more than `cap + 1` of them. */
export async function cappedCount(
  db: Executor,
  table: PgTable,
  filter: SQL | undefined,
  cap: number = TOTAL_CAP,
): Promise<{ total: number; totalCapped: boolean }> {
  const [row] = await db
    .select({ found: count() })
    .from(
      db
        .select({ one: sql`1`.as("one") })
        .from(table)
        .where(filter)
        .limit(cap + 1)
        .as("capped"),
    );
  const found = row?.found ?? 0;
  return { total: Math.min(found, cap), totalCapped: found > cap };
}

/**
 * Position of the last row of a page in `at desc, id desc` order. `at` is the
 * timestamp in UTC with microseconds, as `cursorAt` selects it: a JS Date would
 * drop the microseconds and make the next page skip or repeat rows. `id` is a
 * numeric identity or a text/uuid key.
 */
export interface CursorPosition {
  at: string;
  id: string | number;
}

export class InvalidCursorError extends Error {
  constructor() {
    super("Invalid cursor");
    this.name = "InvalidCursorError";
  }
}

const AT_FORMAT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{6})Z$/;

// The regex fixes the shape; the round trip through Date rejects impossible
// dates such as 02-30, which Postgres would refuse with an error (a 500).
function isValidAt(at: string): boolean {
  if (!AT_FORMAT.test(at)) return false;
  // Postgres has no year 0000 ("date/time field value out of range"), though Date accepts it.
  if (Number(at.slice(0, 4)) < 1) return false;
  const date = new Date(`${at.slice(0, 23)}Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 23) === at.slice(0, 23);
}

// The third element binds the cursor to the reader's scope (for example the
// client id of a client-scoped read): a cursor issued to one scope is invalid in
// another, so it gets the same answer as a cursor that never existed.
const positionSchema = z.tuple([
  z.string().refine(isValidAt),
  z.union([z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/)]),
  z.string().max(128),
]);

export const pageLimitSchema = z.number().int().min(1).max(100);

/** Scope key of reads that are not client-scoped (admin-only reads). */
const UNSCOPED = "";

export function encodeCursor(position: CursorPosition, scopeKey: string = UNSCOPED): string {
  return Buffer.from(JSON.stringify([position.at, position.id, scopeKey])).toString("base64url");
}

/** Checks the id of a decoded cursor against the key column's type, such as isUuid for a uuid key. */
export type CursorIdCheck = (id: string | number) => boolean;

/** For a numeric identity key (bigint): a text id would reach Postgres and fail there (a 500). */
export const isNumericId: CursorIdCheck = (id) => typeof id === "number";

/**
 * Client-scoped reads must pass their scope key (the client id) when encoding
 * and decoding. Reads keyed by a uuid pass `isValidId`: a well-formed cursor
 * with an id of another type would otherwise reach Postgres and fail there (a 500).
 */
export function decodeCursor(cursor: string, scopeKey: string = UNSCOPED, isValidId?: CursorIdCheck): CursorPosition {
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw new InvalidCursorError();
  }
  const parsed = positionSchema.safeParse(raw);
  if (!parsed.success || parsed.data[2] !== scopeKey) throw new InvalidCursorError();
  const [at, id] = parsed.data;
  if (isValidId && !isValidId(id)) throw new InvalidCursorError();
  return { at, id };
}

/** The timestamp in the cursor format, to select alongside a row. Independent of the session's TimeZone and DateStyle. */
export function cursorAt(at: AnyPgColumn): SQL<string> {
  return sql<string>`to_char(${at} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

/** Condition for the rows after the cursor in `at desc, id desc` order. */
export function afterCursor(
  at: AnyPgColumn,
  id: AnyPgColumn,
  cursor: string | undefined,
  scopeKey: string = UNSCOPED,
  isValidId?: CursorIdCheck,
): SQL | undefined {
  if (cursor === undefined) return undefined;
  const position = decodeCursor(cursor, scopeKey, isValidId);
  return sql`(${at}, ${id}) < (${position.at}::timestamptz, ${position.id})`;
}

/**
 * Builds a page from up to `limit + 1` rows: the extra row only tells whether
 * there is a next page.
 */
export function toPage<R extends { id: string | number; cursorAt: string }, T>(
  rows: R[],
  limit: number,
  total: number,
  toItem: (row: R) => T,
  scopeKey: string = UNSCOPED,
): Page<T> {
  const pageRows = rows.slice(0, limit);
  const last = pageRows.at(-1);
  const nextCursor = rows.length > limit && last ? encodeCursor({ at: last.cursorAt, id: last.id }, scopeKey) : null;
  return { items: pageRows.map(toItem), nextCursor, total };
}