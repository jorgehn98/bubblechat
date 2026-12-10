import { sql } from "drizzle-orm";

import { getDb } from "@/platform/db";
import type { JobOptions } from "@/platform/jobs";

import { LOCK_NAMESPACE } from "./store";

export const purgeStaleImportsJob = {
  name: "catalogue.purge-stale-imports",
  // Daily at 03:45 UTC. No retries: what is left is deleted the next day.
  options: { cron: "45 3 * * *", retryLimit: 0, expireInSeconds: 300 },
} as const satisfies { name: string; options: JobOptions };

/**
 * Deletes the prepared imports whose hour has passed, with the parsed file they hold (CAT-D14). An applied
 * import is kept: its rows are already emptied, and without it the page of its result would say that
 * nothing was applied. A bot with a preview, review or apply in progress is skipped, without waiting: those
 * hold the bot's lock and only lock the import's row at their last write. A job channel: no scope, only a
 * count back, which is also all it logs.
 */
export async function purgeStaleImports(): Promise<{ deleted: number }> {
  const result = await getDb().execute(sql`
    with due as materialized (
      select bot_id from cat_imports where status = 'prepared' and expires_at <= now()),
    idle as materialized (
      select bot_id from due where pg_try_advisory_xact_lock(${LOCK_NAMESPACE}::int, hashtext(lower(bot_id::text)))),
    picked as (
      select i.bot_id from cat_imports i join idle using (bot_id)
      where i.status = 'prepared' and i.expires_at <= now()
      for update of i skip locked)
    delete from cat_imports d using picked p where d.bot_id = p.bot_id`);
  if (result.count > 0) console.warn(`Deleted ${result.count} expired catalogue imports`);
  return { deleted: result.count };
}
