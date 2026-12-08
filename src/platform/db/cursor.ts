import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

/** One page of a read model: deterministic order, opaque cursor and the total without the cursor. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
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
  const date = new Date(`${at.slice(0, 23)}Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 23) === at.slice(0, 23);
}

const positionSchema = z.tuple([
  z.string().refine(isValidAt),
  z.union([z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/)]),
]);

export const pageLimitSchema = z.number().int().min(1).max(100);

export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(JSON.stringify([position.at, position.id])).toString("base64url");
}

export function decodeCursor(cursor: string): CursorPosition {
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw new InvalidCursorError();
  }
  const parsed = positionSchema.safeParse(raw);
  if (!parsed.success) throw new InvalidCursorError();
  const [at, id] = parsed.data;
  return { at, id };
}

/** The timestamp in the cursor format, to select alongside a row. Independent of the session's TimeZone and DateStyle. */
export function cursorAt(at: AnyPgColumn): SQL<string> {
  return sql<string>`to_char(${at} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

/** Condition for the rows after the cursor in `at desc, id desc` order. */
export function afterCursor(at: AnyPgColumn, id: AnyPgColumn, cursor: string | undefined): SQL | undefined {
  if (cursor === undefined) return undefined;
  const position = decodeCursor(cursor);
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
): Page<T> {
  const pageRows = rows.slice(0, limit);
  const last = pageRows.at(-1);
  const nextCursor = rows.length > limit && last ? encodeCursor({ at: last.cursorAt, id: last.id }) : null;
  return { items: pageRows.map(toItem), nextCursor, total };
}