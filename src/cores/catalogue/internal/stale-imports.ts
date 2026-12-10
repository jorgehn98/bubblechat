import { sql } from "drizzle-orm";

import { getDb } from "@/platform/db";
import type { JobOptions } from "@/platform/jobs";

import { LOCK_NAMESPACE } from "./store";

export const purgeStaleImportsJob = {
  name: "catalogue.purge-stale-imports",
  // Every hour, at minute 45 UTC: an import is due after its hour, and what it staged can weigh about a gigabyte per bot
  // (CAT-D17). No retries: the next hour takes what is left. The cascade over the staged lines of a large import takes seconds.
  options: { cron: "45 * * * *", retryLimit: 0, expireInSeconds: 900 },
} as const satisfies { name: string; options: JobOptions };

/**
 * Deletes the prepared imports whose hour has passed, and the ones left staging by an upload that never ended (a
 * restart, a client that went away), with the staged lines of both (CAT-D14). An applied import is kept: its lines
 * are already deleted, and without it the page of its result would say that nothing was applied. A bot with a
 * preview, review or apply in progress is skipped, without waiting: those hold the bot's lock and only lock the
 * import's row at their last write; a staging import never holds it while the file arrives, and one still within
 * its hour is not due. A job channel: no scope, only a count back, which is also all it logs.
 */
export async function purgeStaleImports(): Promise<{ deleted: number }> {
  const result = await getDb().execute(sql`
    with due as materialized (
      select distinct bot_id from cat_imports where status in ('prepared', 'staging') and expires_at <= now()),
    idle as materialized (
      select bot_id from due where pg_try_advisory_xact_lock(${LOCK_NAMESPACE}::int, hashtext(lower(bot_id::text)))),
    picked as (
      select i.id from cat_imports i join idle using (bot_id)
      where i.status in ('prepared', 'staging') and i.expires_at <= now()
      for update of i skip locked)
    delete from cat_imports d using picked p where d.id = p.id`);
  if (result.count > 0) console.warn(`Deleted ${result.count} expired catalogue imports`);
  return { deleted: result.count };
}
