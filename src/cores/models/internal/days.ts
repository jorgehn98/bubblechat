import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

// Everything about money per day is per UTC day, written `YYYY-MM-DD`.

export const daySchema = z.iso.date("invalid");

export const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

export const addDays = (day: string, count: number): string => utcDay(new Date(Date.parse(day) + count * 86_400_000));

/** The calls of one UTC day, as a condition on `mdl_calls.at`. */
export const onDay = (day: string): SQL => sql`(at >= ${`${day}T00:00:00Z`}::timestamptz and at < ${`${addDays(day, 1)}T00:00:00Z`}::timestamptz)`;

/**
 * Whether the `/activity` of a client's key reports its embeddings (MDL-D19). If it does not, they are not part of
 * the real figure and are added on top with their estimate. To be settled with a real account (T59).
 */
export const ACTIVITY_INCLUDES_EMBEDDINGS = true;

/** The calls a day's real figure stands for: those paid by the client's own key. The rest keep their estimate. */
export const coveredCalls = (includesEmbeddings: boolean): SQL =>
  includesEmbeddings ? sql`key_mode = 'client'` : sql`(key_mode = 'client' and purpose <> 'embedding')`;
