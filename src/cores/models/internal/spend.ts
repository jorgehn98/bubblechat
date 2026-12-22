import { sql, type SQL } from "drizzle-orm";

import type { Executor } from "@/platform/db";

export type CapState = "none" | "ok" | "near" | "reached";

/** A bot's cap and what it has spent, as exact decimal text; `null` cap fields when it has no cap. */
export interface SpendRow {
  botId: string;
  monthlyUsd: string | null;
  hourlyUsd: string | null;
  spentMonthUsd: string;
  spentHourUsd: string;
  pendingCalls: number;
  /** The month's spend reached 80 % of the monthly cap. */
  near: boolean;
  /** The month's known spend, on its own, reached the monthly cap. */
  monthlySpent: boolean;
  /** The month's spend, with what is not recorded yet, reached the monthly cap or leaves no room for one more turn. */
  monthlyReached: boolean;
  /** The same of the last hour's spend and the hourly ceiling. */
  hourlyReached: boolean;
}

export const NEAR_PERCENT = 80;
// Hourly ceiling: 10 % of the monthly cap, at least 0.50 USD. It holds back a burst, because a cost
// is only known when its response ends. Derived, no column (MDL-D12).
const HOURLY_SHARE = "0.10";
const HOURLY_MINIMUM = "0.50";
// What a turn of a bot with no known turn yet is expected to cost, in USD.
const TURN_ESTIMATE = "0.01";

/** The instant the windows are measured from, as a timestamptz parameter. */
export const instant = (asOf: Date): SQL => sql`${asOf.toISOString()}::timestamptz`;

/** The first instant of the UTC month of `at`. */
export const monthStartOf = (at: SQL): SQL => sql`(date_trunc('month', ${at} at time zone 'utc') at time zone 'utc')`;

/**
 * What must still fit under a cap for one more turn to start, when the cost of others is not known yet: theirs and its
 * own. The others are the `ahead` running ones, plus those that ended in the last 10 minutes with their cost still
 * pending (a cancelled one). Each turn counts as the average of the bot's latest chat turns that cost something, or as
 * 0.01 USD without any: free ones say nothing of the next. It multiplies before dividing, so that rounding the average
 * does not refuse an exact fit. With no others it is 0, so the known spend decides alone.
 */
const unsettledTurns = (at: SQL, ahead: number): SQL => sql`
  select case when others = 0 then 0 else coalesce((
    select (others + 1) * sum(r.cost_usd) / count(distinct r.turn_id)
    from (
      select h.turn_id, h.cost_usd from mdl_calls h
      where h.bot_id = b.bot_id and h.purpose = 'chat' and h.cost_state = 'known' and h.cost_usd > 0 and h.at >= ${at} - interval '30 days'
      order by h.at desc limit 100
    ) r
  ), (others + 1) * ${sql.raw(TURN_ESTIMATE)}) end as usd
  from (
    select ${ahead}::int + count(distinct k.turn_id) as others from mdl_calls k
    where k.bot_id = b.bot_id and k.purpose = 'chat' and k.cost_state = 'pending' and k.outcome <> 'started' and k.settled_at > ${at} - interval '10 minutes'
  ) o`;

/**
 * The cap and the spend of each bot, in one statement. Money is `numeric` in SQL, compared there and
 * returned as text: no float ever touches it (MDL-D4). Every purpose counts, only known costs add up,
 * and the (bot_id, at) index serves the lookup. With `onlyCapped`, bots without a cap are left out
 * and their calls are not read. `extraUsd` (decimal texts, summed in SQL) is spend not recorded yet, such as the
 * steps of a turn that is still running: it counts toward both limits being reached, not toward `near` nor `monthlySpent`.
 * With `turnsAhead`, the bot's other running turns, a limit is also reached when what they and one more are expected to
 * cost does not fit under it (`unsettledTurns`); an exact fit is not reaching it.
 */
export async function readSpend(
  db: Executor,
  botIds: readonly string[],
  asOf: Date,
  onlyCapped = false,
  extraUsd: readonly string[] = [],
  turnsAhead?: number,
): Promise<Map<string, SpendRow>> {
  const result = new Map<string, SpendRow>();
  if (botIds.length === 0) return result;
  const at = instant(asOf);
  const extra = extraUsd.length === 0 ? sql`0` : sql.join(extraUsd.map((usd) => sql`${usd}::numeric`), sql` + `);
  const unsettled = turnsAhead === undefined ? sql`select 0 as usd` : unsettledTurns(at, turnsAhead);
  const monthStart = monthStartOf(at);
  const bots = sql.join(botIds.map((id) => sql`(${id}::text)`), sql`, `);
  const join = onlyCapped ? sql`inner join` : sql`left join`;
  const rows = await db.execute<{
    bot_id: string;
    monthly: string | null;
    hourly: string | null;
    month_spent: string;
    hour_spent: string;
    pending: number;
    near: boolean | null;
    monthly_spent: boolean | null;
    monthly_reached: boolean | null;
    hourly_reached: boolean | null;
  }>(sql`
    select b.bot_id,
      c.monthly_usd::text as monthly,
      c.hourly::text as hourly,
      s.month_spent::text as month_spent,
      s.hour_spent::text as hour_spent,
      s.pending,
      s.month_spent >= c.monthly_usd * ${sql.raw(String(NEAR_PERCENT))} / 100 as near,
      s.month_spent >= c.monthly_usd as monthly_spent,
      s.month_spent + ${extra} >= c.monthly_usd or s.month_spent + ${extra} + u.usd > c.monthly_usd as monthly_reached,
      s.hour_spent + ${extra} >= c.hourly or s.hour_spent + ${extra} + u.usd > c.hourly as hourly_reached
    from (values ${bots}) as b(bot_id)
    ${join} (
      select bot_id, monthly_usd, round(greatest(monthly_usd * ${sql.raw(HOURLY_SHARE)}, ${sql.raw(HOURLY_MINIMUM)}), 4) as hourly
      from mdl_bot_caps
    ) c on c.bot_id = b.bot_id
    cross join lateral (
      select
        coalesce(sum(k.cost_usd) filter (where k.cost_state = 'known' and k.at >= ${monthStart}), 0) as month_spent,
        coalesce(sum(k.cost_usd) filter (where k.cost_state = 'known' and k.at >= ${at} - interval '1 hour'), 0) as hour_spent,
        (count(*) filter (where k.cost_state = 'pending' and k.at >= ${monthStart}))::int as pending
      from mdl_calls k
      where k.bot_id = b.bot_id and k.at >= least(${monthStart}, ${at} - interval '1 hour')
    ) s
    cross join lateral (${unsettled}) u
  `);
  for (const row of rows) {
    result.set(row.bot_id, {
      botId: row.bot_id,
      monthlyUsd: row.monthly,
      hourlyUsd: row.hourly,
      spentMonthUsd: row.month_spent,
      spentHourUsd: row.hour_spent,
      pendingCalls: row.pending,
      near: row.near === true,
      monthlySpent: row.monthly_spent === true,
      monthlyReached: row.monthly_reached === true,
      hourlyReached: row.hourly_reached === true,
    });
  }
  return result;
}

/** The state of a bot's cap: reached when it is blocked now (monthly cap or hourly ceiling), near from 80 % of the month. */
export function capStateOf(row: SpendRow | undefined): CapState {
  if (!row || row.monthlyUsd === null) return "none";
  if (row.monthlyReached || row.hourlyReached) return "reached";
  return row.near ? "near" : "ok";
}
