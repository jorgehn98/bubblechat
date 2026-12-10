import { and, desc, gte, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { assertAdmin, InvalidInputError, parseInput, type Scope } from "@/platform/domain";
import type { JobOptions } from "@/platform/jobs";
import { round } from "@/platform/money";

import { mdlSpendAnomalies } from "../schema";
import { safeRecord } from "./calls";
import { addDays, daySchema, startOfDay, utcDay } from "./days";

export const detectAnomaliesJob = {
  name: "models.detect-anomalies",
  options: { cron: "10 * * * *", retryLimit: 1, expireInSeconds: 300 },
} as const satisfies { name: string; options: JobOptions };

// What counts as unusual spend (MDL-D23); to be reviewed with the first real week (T59).
const BASELINE_DAYS = 14;
const HISTORY_DAYS = 7;
const TIMES_BASELINE = 3;
const OVER_BASELINE_USD = 1;
const WITHOUT_HISTORY_USD = 5;

/**
 * Handler of the hourly job: looks at yesterday and today (UTC) of every bot that spent on either. The baseline is
 * the daily average of the 14 complete days before, counting a day without spend as 0 and starting at the bot's first
 * call. Spend is the known estimate, never the reconciled figure, so today and the baseline are measured alike. The
 * insert decides the event, once per bot and day; a day whose spend keeps growing only updates its row.
 */
export async function detectAnomalies({ now = new Date() }: { now?: Date } = {}): Promise<void> {
  const db = getDb();
  const today = utcDay(now);
  const yesterday = addDays(today, -1);
  const found = await db.execute<{ bot_id: string; client_id: string; day: string; spent: string; baseline: string }>(sql`
    with bots as (
      select bot_id, max(client_id) as client_id from mdl_calls
      where at >= ${startOfDay(yesterday)} and at < ${startOfDay(addDays(today, 1))} and cost_state = 'known'
      group by bot_id
    ), targets as (
      select b.bot_id, b.client_id, d.day, f.first_day, greatest(d.day - ${sql.raw(String(BASELINE_DAYS))}, f.first_day) as since
      from bots b
      cross join (values (${yesterday}::date), (${today}::date)) as d(day)
      cross join lateral (select (min(at) at time zone 'utc')::date as first_day from mdl_calls where bot_id = b.bot_id) f
    ), measured as (
      select t.bot_id, t.client_id, t.day, t.day - t.first_day as history, s.spent, s.before / greatest(t.day - t.since, 1) as baseline
      from targets t
      -- Lateral so that each bot reads only its own window through (bot_id, at); a plain join reads every call.
      cross join lateral (
        select
          coalesce(sum(k.cost_usd) filter (where (k.at at time zone 'utc')::date = t.day), 0) as spent,
          coalesce(sum(k.cost_usd) filter (where (k.at at time zone 'utc')::date < t.day), 0) as before
        from mdl_calls k
        where k.bot_id = t.bot_id and k.cost_state = 'known'
          and k.at >= (t.since::timestamp at time zone 'utc') and k.at < ((t.day + 1)::timestamp at time zone 'utc')
      ) s
    )
    select bot_id, client_id, day::text as day, spent::numeric(18, 12)::text as spent, baseline::numeric(18, 12)::text as baseline
    from measured
    where case
      when history < ${sql.raw(String(HISTORY_DAYS))} then spent > ${sql.raw(String(WITHOUT_HISTORY_USD))}
      else spent >= baseline * ${sql.raw(String(TIMES_BASELINE))} and spent >= baseline + ${sql.raw(String(OVER_BASELINE_USD))}
    end
    order by day, bot_id
  `);

  for (const { bot_id: botId, client_id: clientId, day, spent: spentUsd, baseline: baselineUsd } of found) {
    await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(mdlSpendAnomalies)
        .values({ botId, clientId, day, spentUsd, baselineUsd, detectedAt: now, updatedAt: now })
        .onConflictDoNothing()
        .returning({ botId: mdlSpendAnomalies.botId });
      if (inserted.length > 0) {
        // The event is read by a person in the activity log: cents there, the exact figures in the table.
        const data = { day, spentUsd: round(spentUsd, 2), baselineUsd: round(baselineUsd, 2) };
        await safeRecord({ level: "warn", code: "models.spend_anomaly", clientId, subjectType: "bot", subjectId: botId, data }, tx);
        return;
      }
      await tx
        .update(mdlSpendAnomalies)
        .set({ spentUsd, baselineUsd, updatedAt: now })
        .where(and(sql`bot_id = ${botId} and day = ${day}::date`, lt(mdlSpendAnomalies.spentUsd, spentUsd)));
    });
  }
}

const MAX_SINCE_DAYS = 90;
const MAX_ANOMALIES = 200;

export type SpendAnomaly = typeof mdlSpendAnomalies.$inferSelect;

/** The anomalies detected or still growing since a UTC day of the last 90, latest change first. Admin only. */
export async function spendAnomalies(scope: Scope, input: { since: string }): Promise<SpendAnomaly[]> {
  assertAdmin(scope);
  const { since } = parseInput(z.strictObject({ since: daySchema }), input);
  if (since < addDays(utcDay(new Date()), -MAX_SINCE_DAYS)) throw new InvalidInputError({ since: "out_of_window" });
  return getDb()
    .select()
    .from(mdlSpendAnomalies)
    .where(gte(mdlSpendAnomalies.updatedAt, new Date(since)))
    .orderBy(desc(mdlSpendAnomalies.updatedAt), mdlSpendAnomalies.botId, mdlSpendAnomalies.day)
    .limit(MAX_ANOMALIES);
}
