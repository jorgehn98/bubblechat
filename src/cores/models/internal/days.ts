import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

// Everything about money per day is per UTC day, written `YYYY-MM-DD`.

export const daySchema = z.iso.date("invalid");

export const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

export const addDays = (day: string, count: number): string => utcDay(new Date(Date.parse(day) + count * 86_400_000));

/** The first instant of a UTC day, as a timestamptz parameter. */
export const startOfDay = (day: string): SQL => sql`${`${day}T00:00:00Z`}::timestamptz`;

/** The calls between two UTC days, both included, as a condition on `mdl_calls.at`. */
export const inDays = (from: string, to: string): SQL => sql`(at >= ${startOfDay(from)} and at < ${startOfDay(addDays(to, 1))})`;

/**
 * Whether the `/activity` of a client's key reports its embeddings (MDL-D19). If it does not, they are not part of
 * the real figure of an `activity` day and are added on top with their estimate. To be settled with a real account.
 */
export const ACTIVITY_INCLUDES_EMBEDDINGS = true;

/**
 * The same for reranks (MDL-D28): `true` until a real account shows that `/activity` leaves `/rerank` out, the same
 * assumption as for embeddings, so that a client is never charged twice for one. To be settled with the real
 * reconciliation test (G-E4.3).
 */
export const ACTIVITY_INCLUDES_RERANK = true;

/** Which purposes the `/activity` of a key reports, beyond chat and analytics; tests pass the other values. */
export interface ActivityCoverage {
  includesEmbeddings?: boolean;
  includesRerank?: boolean;
}

/**
 * The calls a day's real figure stands for: those paid by the client's own key, less the purposes `/activity` does
 * not report. The rest keep their estimate. `source` is the day's: a pasted key's running total (`key_usage`) holds
 * everything the key paid.
 */
export function coveredCalls({ includesEmbeddings = ACTIVITY_INCLUDES_EMBEDDINGS, includesRerank = ACTIVITY_INCLUDES_RERANK }: ActivityCoverage, source: SQL): SQL {
  const unreported = [...(includesEmbeddings ? [] : ["embedding"]), ...(includesRerank ? [] : ["rerank"])];
  if (unreported.length === 0) return sql`key_mode = 'client'`;
  return sql`(key_mode = 'client' and (purpose not in (${sql.join(unreported.map((purpose) => sql`${purpose}`), sql`, `)}) or ${source} = 'key_usage'))`;
}
