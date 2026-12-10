import { sql } from "drizzle-orm";
import { z } from "zod";

import { ownerOf } from "@/cores/bots";
import { getDb } from "@/platform/db";
import { assertAdmin, NotFoundError, parseInput, type Scope } from "@/platform/domain";

import { guarded } from "./internal/errors";
import { DEFAULT_RETENTION_MONTHS } from "./schema";

/** Most leads one purge call deletes: a short transaction that holds few locks (LED-D17). */
const MAX_PURGE_BATCH = 500;

/** A purge batch gives up after this long, so a stuck statement cannot hold its row locks for good. */
const PURGE_STATEMENT_TIMEOUT = "60s";

/** The months of a retention period, 1 to 120: the one rule of `setRetention` and `retentionImpact`. */
export const monthsSchema = z.number("invalid").int("invalid").min(1, "too_small").max(120, "too_large");
const purgeSchema = z.strictObject({ limit: z.number("invalid").int("invalid").min(1, "too_small").max(MAX_PURGE_BATCH, "too_large") });

/**
 * How many of the bot's leads the next daily purge could delete if it kept `months`: those created longer ago
 * than that, by the same date the purge uses, and those that will be within the next 24 hours. Admin only; a bot that does not exist
 * is NotFoundError. The screen asks before the admin lowers the period.
 */
export async function retentionImpact(scope: Scope, botId: string, months: number): Promise<number> {
  assertAdmin(scope);
  const wanted = parseInput(monthsSchema, months);
  if (!(await ownerOf(botId))) throw new NotFoundError();
  // The day ahead is added both ways: subtracting months clamps to the end of a shorter month (CNV-D13).
  const rows = await guarded(() =>
    getDb().execute<{ total: number }>(sql`
      select count(*)::int as total from led_leads
      where bot_id = ${botId} and created_at < greatest((now() + interval '1 day') - make_interval(months => ${wanted}::int), now() - make_interval(months => ${wanted}::int) + interval '1 day')`),
  );
  return rows[0]?.total ?? 0;
}

/** What the purge deletes. One fragment for the delete and the count, so the two cannot drift. */
const duePurge = sql`
  led_leads l
  left join led_forms f on f.bot_id = l.bot_id
  where l.created_at < now() - make_interval(months => coalesce(f.retention_months, ${DEFAULT_RETENTION_MONTHS}::int))`;

/**
 * One batch of the daily purge (LED-D17): deletes up to `limit` (500 at most) leads created longer ago than
 * their own bot's period (its form's `retention_months`, 24 when the bot has no form). The date is
 * computed in the database with `now()`. Rows another transaction holds are skipped. A delivery job
 * queued for a purged lead finds no row and does nothing. A job channel: no scope, only a count back.
 * Call it again while it returns `limit` rows.
 *
 * With `countOnly` it deletes nothing and returns how many leads are due now, all of them, not a batch.
 */
export function purgeExpired(input: { limit: number }): Promise<{ deleted: number }>;
export function purgeExpired(input: { countOnly: true }): Promise<{ due: number }>;
export async function purgeExpired(input: { limit: number } | { countOnly: true }): Promise<{ deleted: number } | { due: number }> {
  if ("countOnly" in input) {
    const rows = await guarded(() => getDb().execute<{ due: number }>(sql`select count(*)::int as due from ${duePurge}`));
    return { due: rows[0]?.due ?? 0 };
  }
  const batch = parseInput(purgeSchema, input).limit;
  const result = await guarded(() =>
    getDb().transaction(async (tx) => {
      // set_config(..., true) is SET LOCAL with a bound value: it ends with this transaction.
      await tx.execute(sql`select set_config('statement_timeout', ${PURGE_STATEMENT_TIMEOUT}, true)`);
      return tx.execute(sql`
        with picked as (
          select l.id from ${duePurge}
          limit ${batch}
          for update of l skip locked)
        delete from led_leads d using picked p where d.id = p.id`);
    }),
  );
  return { deleted: result.count };
}
