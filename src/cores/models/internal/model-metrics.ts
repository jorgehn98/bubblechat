import { sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { assertAdmin, isUuid, parseInput, type Scope } from "@/platform/domain";

import { countedModelSql } from "./calls";

/** One model's (or the bot's) aggregated calls in a UTC month. Money is exact decimal text in USD credits. */
export interface ModelCallStats {
  /** Every mdl_calls row in the group, of any purpose and outcome. */
  calls: number;
  /** Rows whose outcome is failed; an aborted call is not an error. */
  failed: number;
  /** Rows with a measured duration; 0 for old rows and rows created by the cost settlement job. */
  durationSamples: number;
  /** Rows with a measured first text token; only streaming chat steps with text have one. */
  firstTokenSamples: number;
  meanDurationMs: number | null;
  maxDurationMs: number | null;
  meanFirstTokenMs: number | null;
  /** Output tokens per second, aggregated over completed calls with output and duration > 0; null without samples. */
  tokensPerSecond: number | null;
  /** Known cost only, or null when no row has a known cost. */
  costUsd: string | null;
  /** Known cost / calls (a lower bound while costComplete is false); null without calls or known cost. */
  costPerCallUsd: string | null;
  /** True when every call of the group has a known cost (true for an empty group). */
  costComplete: boolean;
}

export interface BotModelMetrics {
  month: string;
  totals: ModelCallStats;
  /** Ordered by calls descending, then model ascending. */
  byModel: Array<{ model: string } & ModelCallStats>;
}

const MAX_BOT_ID_LENGTH = 128;
const monthSchema = z.string("invalid").regex(/^(19[7-9]\d|2\d{3})-(0[1-9]|1[0-2])-01$/, "invalid");
const inputSchema = z.strictObject({ botId: z.string(), month: monthSchema });

const rowSchema = z.object({
  model: z.string().nullable(),
  calls: z.number(),
  failed: z.number(),
  durationSamples: z.number(),
  firstTokenSamples: z.number(),
  meanDurationMs: z.number().nullable(),
  maxDurationMs: z.number().nullable(),
  meanFirstTokenMs: z.number().nullable(),
  tokensPerSecond: z.number().nullable(),
  costUsd: z.string().nullable(),
  costPerCallUsd: z.string().nullable(),
  costComplete: z.boolean().nullable(),
});

const emptyStats = (): ModelCallStats => ({
  calls: 0,
  failed: 0,
  durationSamples: 0,
  firstTokenSamples: 0,
  meanDurationMs: null,
  maxDurationMs: null,
  meanFirstTokenMs: null,
  tokensPerSecond: null,
  costUsd: null,
  costPerCallUsd: null,
  costComplete: true,
});

function statsOf(row: z.infer<typeof rowSchema>): ModelCallStats {
  return {
    calls: row.calls,
    failed: row.failed,
    durationSamples: row.durationSamples,
    firstTokenSamples: row.firstTokenSamples,
    meanDurationMs: row.meanDurationMs,
    maxDurationMs: row.maxDurationMs,
    meanFirstTokenMs: row.meanFirstTokenMs,
    tokensPerSecond: row.tokensPerSecond,
    costUsd: row.costUsd,
    costPerCallUsd: row.costPerCallUsd,
    costComplete: row.costComplete ?? true,
  };
}

const windowOf = (month: string): { since: Date; until: Date } => {
  const since = new Date(`${month}T00:00:00Z`);
  return { since, until: new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + 1, 1)) };
};

/** A bot's model metrics for a UTC month: all purposes, grouped by countedModelSql, admin only (MDL-D8, MDL-D29). */
export async function botModelMetrics(scope: Scope, input: z.input<typeof inputSchema>): Promise<BotModelMetrics> {
  assertAdmin(scope);
  const request = parseInput(inputSchema, input);
  const { month } = request;
  // A string Postgres cannot accept (NUL) or an oversized text id cannot match any bot: the empty month.
  if (request.botId.length > MAX_BOT_ID_LENGTH || request.botId.includes("\u0000")) {
    return { month, totals: emptyStats(), byModel: [] };
  }
  const botId = isUuid(request.botId) ? request.botId.toLowerCase() : request.botId;
  const { since, until } = windowOf(month);
  const rows = await getDb().execute<Record<string, unknown>>(sql`
    with calls as (
      select ${countedModelSql} as model, outcome, cost_state, cost_usd, duration_ms, first_token_ms, output_tokens
      from mdl_calls
      where bot_id = ${botId} and at >= ${since.toISOString()}::timestamptz and at < ${until.toISOString()}::timestamptz
    )
    select
      case when grouping(model) = 1 then null else model end as model,
      count(*)::int as calls,
      (count(*) filter (where outcome = 'failed'))::int as failed,
      count(duration_ms)::int as "durationSamples",
      count(first_token_ms)::int as "firstTokenSamples",
      avg(duration_ms)::float8 as "meanDurationMs",
      max(duration_ms)::int as "maxDurationMs",
      avg(first_token_ms)::float8 as "meanFirstTokenMs",
      (sum(output_tokens) filter (where outcome = 'completed' and duration_ms > 0 and output_tokens > 0) * 1000.0
        / nullif(sum(duration_ms) filter (where outcome = 'completed' and duration_ms > 0 and output_tokens > 0), 0))::float8 as "tokensPerSecond",
      (sum(cost_usd) filter (where cost_state = 'known'))::numeric(30, 12)::text as "costUsd",
      (round(sum(cost_usd) filter (where cost_state = 'known') / nullif(count(*), 0), 12))::numeric(30, 12)::text as "costPerCallUsd",
      bool_and(cost_state = 'known') as "costComplete"
    from calls
    group by grouping sets ((model), ())
    order by grouping(model), calls desc, model asc
  `);
  const parsed = rows.map((row) => rowSchema.parse(row));
  const total = parsed.find((row) => row.model === null);
  return {
    month,
    totals: total === undefined ? emptyStats() : statsOf(total),
    byModel: parsed.filter((row): row is z.infer<typeof rowSchema> & { model: string } => row.model !== null).map((row) => ({ model: row.model, ...statsOf(row) })),
  };
}
