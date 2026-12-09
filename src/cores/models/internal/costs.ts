import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { parseInput } from "@/platform/domain";
import { idSchema } from "@/platform/events/codes";

import { ACTIVITY_INCLUDES_EMBEDDINGS, addDays, coveredCalls, daySchema, inDays } from "./days";

/*
 * The cost reads of `billing` (MDL-D21). They take no Scope: `billing` is their only consumer (owners.json) and checks
 * the scope before handing anything to a client. Money is exact decimal text, added up and split in SQL as `numeric`.
 */

const MAX_RANGE_DAYS = 400;
const MAX_CLIENTS = 500;

const range = { from: daySchema, to: daySchema };

const inRange = ({ from, to }: { from: string; to: string }) => from <= to && to <= addDays(from, MAX_RANGE_DAYS);
const RANGE_ERROR = { path: ["to"], message: "invalid_range" };

const dailySchema = z.strictObject({ ...range, clientIds: z.array(idSchema).max(MAX_CLIENTS, "too_long") }).refine(inRange, RANGE_ERROR);
const breakdownSchema = z.strictObject({ ...range, clientId: idSchema }).refine(inRange, RANGE_ERROR);

const money = (value: SQL): SQL => sql`(${value})::numeric(30, 12)::text`;

export interface DailyCost {
  clientId: string;
  /** UTC day, `YYYY-MM-DD`. */
  day: string;
  /** What the day costs: the real figure plus what it does not cover, or the estimate while it is not reconciled. */
  costUsd: string;
  reconciled: boolean;
  /** The known costs of every call of the day. */
  estimateUsd: string;
  /** What OpenRouter says the client's key spent; null while the day is not reconciled. */
  actualUsd: string | null;
  pendingCalls: number;
  /** Whose keys the day's calls used. */
  keyMode: "instance" | "client" | "mixed";
}

/** The cost of each client and UTC day with calls or reconciled, even at zero, by client and day. */
export async function dailyCostByClient(
  input: { from: string; to: string; clientIds: readonly string[] },
  { includesEmbeddings = ACTIVITY_INCLUDES_EMBEDDINGS }: { includesEmbeddings?: boolean } = {},
): Promise<DailyCost[]> {
  const { from, to, clientIds } = parseInput(dailySchema, input);
  if (clientIds.length === 0) return [];
  const clients = sql.join(clientIds.map((id) => sql`${id}`), sql`, `);
  const rows = await getDb().execute<Record<keyof DailyCost, unknown>>(sql`
    with calls as (
      select client_id, (at at time zone 'utc')::date as day,
        coalesce(sum(cost_usd) filter (where cost_state = 'known'), 0) as estimate,
        coalesce(sum(cost_usd) filter (where cost_state = 'known' and not ${coveredCalls(includesEmbeddings, sql`'activity'`)}), 0) as uncovered_activity,
        coalesce(sum(cost_usd) filter (where cost_state = 'known' and not ${coveredCalls(includesEmbeddings, sql`'key_usage'`)}), 0) as uncovered_key_usage,
        (count(*) filter (where cost_state = 'pending'))::int as pending,
        case when bool_and(key_mode = 'client') then 'client' when bool_and(key_mode = 'instance') then 'instance' else 'mixed' end as key_mode
      from mdl_calls
      where client_id in (${clients}) and ${inDays(from, to)}
      group by 1, 2
    ), figures as (
      select client_id, day, actual_usd, source from mdl_reconciled_days
      where client_id in (${clients}) and day between ${from}::date and ${to}::date and status = 'ok'
    )
    select coalesce(c.client_id, f.client_id) as "clientId",
      coalesce(c.day, f.day)::text as day,
      ${money(sql`case
        when f.actual_usd is null then c.estimate
        else f.actual_usd + coalesce(case f.source when 'key_usage' then c.uncovered_key_usage else c.uncovered_activity end, 0)
      end`)} as "costUsd",
      f.actual_usd is not null as reconciled,
      ${money(sql`coalesce(c.estimate, 0)`)} as "estimateUsd",
      f.actual_usd::text as "actualUsd",
      coalesce(c.pending, 0) as "pendingCalls",
      coalesce(c.key_mode, 'client') as "keyMode"
    from calls c
    full join figures f on f.client_id = c.client_id and f.day = c.day
    order by 1, 2
  `);
  return [...rows] as unknown as DailyCost[];
}

export interface CostPart {
  /** The bot id, model or purpose; null is what cannot be attributed to any. */
  key: string | null;
  usd: string;
}

export interface CostBreakdown {
  byBot: CostPart[];
  byModel: CostPart[];
  byPurpose: CostPart[];
}

/**
 * A reconciled day's real figure split in proportion to the estimates of the calls it covers, each part rounded to
 * 12 decimals; a day with no such estimate is all unattributed.
 */
const split = (column: SQL, days: SQL): SQL => sql`
  select ${column} as key, round(max(b.actual) * sum(b.usd) / max(b.total), 12) as usd
  from covered b where b.total > 0 and b.day in (select day from ${days}) group by b.day, ${column}
  union all
  select null, d.actual from ${days} d where not exists (select 1 from covered b where b.day = d.day and b.total > 0)
`;

const dimension = (name: keyof CostBreakdown, parts: SQL): SQL => sql`
  select ${name}::text as dimension, p.key, sum(p.usd) as usd from (${parts}) p group by p.key having sum(p.usd) > 0
`;

/**
 * A client's cost between two UTC days by bot, model and purpose, largest first. A day that is not reconciled, and
 * the calls a real figure does not cover, count at their estimate. A reconciled figure is split by bot and purpose in
 * proportion to the estimates, and by model as `/activity` reports it (a pasted key reports none: in proportion too).
 * The parts may differ from the day's total in the twelfth decimal: bill with `dailyCostByClient`.
 */
export async function costBreakdown(
  input: { clientId: string; from: string; to: string },
  { includesEmbeddings = ACTIVITY_INCLUDES_EMBEDDINGS }: { includesEmbeddings?: boolean } = {},
): Promise<CostBreakdown> {
  const { clientId, from, to } = parseInput(breakdownSchema, input);
  const model = sql`lower(coalesce(model_used, model_requested))`;
  const rows = await getDb().execute<{ dimension: keyof CostBreakdown; key: string | null; usd: string }>(sql`
    with days as (
      select day, actual_usd as actual, source from mdl_reconciled_days
      where client_id = ${clientId} and day between ${from}::date and ${to}::date and status = 'ok'
    ), pasted as (
      select d.day, d.actual from days d
      where exists (select 1 from mdl_daily_actuals a where a.client_id = ${clientId} and a.day = d.day and a.model = '*')
    ), calls as (
      select (at at time zone 'utc')::date as day, bot_id, ${model} as model, purpose, key_mode, cost_usd as usd
      from mdl_calls
      where client_id = ${clientId} and ${inDays(from, to)} and cost_state = 'known'
    ), estimated as (
      select c.* from calls c left join days d on d.day = c.day where d.day is null or not ${coveredCalls(includesEmbeddings, sql`d.source`)}
    ), covered as (
      select c.*, d.actual, sum(c.usd) over (partition by c.day) as total
      from calls c join days d on d.day = c.day where ${coveredCalls(includesEmbeddings, sql`d.source`)}
    )
    select x.dimension, x.key, ${money(sql`x.usd`)} as usd from (
      ${dimension("byBot", sql`select bot_id as key, usd from estimated union all ${split(sql`b.bot_id`, sql`days`)}`)}
      union all
      ${dimension("byPurpose", sql`select purpose as key, usd from estimated union all ${split(sql`b.purpose`, sql`days`)}`)}
      union all
      ${dimension("byModel", sql`
        select model as key, usd from estimated
        union all
        select lower(a.model), a.usage_usd from mdl_daily_actuals a join days d on d.day = a.day
        where a.client_id = ${clientId} and a.model <> '*'
        union all
        ${split(sql`b.model`, sql`pasted`)}
      `)}
    ) x
    order by x.usd desc, x.key
  `);
  const breakdown: CostBreakdown = { byBot: [], byModel: [], byPurpose: [] };
  for (const { dimension: name, key, usd } of rows) breakdown[name].push({ key, usd });
  return breakdown;
}
