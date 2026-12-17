import { performance } from "node:perf_hooks";

import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import type { Executor } from "@/platform/db";
import { safeErrorCode } from "@/platform/db";
import { record, type EventInput } from "@/platform/events";
import { sendJob, type JobOptions } from "@/platform/jobs";

import { mdlCalls } from "../schema";

export type CallRow = typeof mdlCalls.$inferInsert;

// Bounded so it always fits the id pattern of job payloads and events.
export const GENERATION_ID = /^gen-[0-9A-Za-z-]{1,124}$/;

// Upstream values are untrusted: anything that would not fit its column is dropped
// (null) instead of failing the write that records the call.
const INT4_MAX = 2_147_483_647;
// numeric(18, 12) holds up to 999999.999999999999.
const MAX_COST = 1_000_000;
const SHORT_TEXT = /^[^\p{Cc}]{1,200}$/u;

export const boundedCount = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= INT4_MAX ? value : null;

/** A monotonic clock for measuring request durations; tests inject their own. */
export type Clock = () => number;
export const monotonicClock: Clock = () => performance.now();

/** A measured time in whole milliseconds, or null when it is invalid or does not fit its column. */
export function boundedDuration(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  const rounded = Math.round(value);
  return rounded <= INT4_MAX ? rounded : null;
}

export interface CallTiming {
  durationMs: number | null;
  firstTokenMs: number | null;
}

/** Duration from `start` to `end`, and since `start` to the first text, both on the same clock. */
export function timingSince(start: number, end: number, firstTokenAt?: number): CallTiming {
  const durationMs = boundedDuration(end - start);
  if (durationMs === null) return { durationMs: null, firstTokenMs: null };
  if (firstTokenAt === undefined) return { durationMs, firstTokenMs: null };
  const firstTokenMs = boundedDuration(firstTokenAt - start);
  return { durationMs, firstTokenMs: firstTokenMs === null ? null : Math.min(firstTokenMs, durationMs) };
}

// JSON numbers arrive as doubles; their shortest string form is the decimal
// OpenRouter sent, and Postgres parses it (exponent included) without float math.
export const boundedCost = (value: unknown): string | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value < MAX_COST ? String(value) : null;

/**
 * The model the reads count a call under, in lowercase. A chat step or an analysis names the model that answered, which
 * may be a fallback, in OpenRouter's own spelling. An embedding or a rerank has no fallback, and what its answer names is
 * the provider's spelling of the model (`rerank-v4.0-fast` from Cohere, `Cohere-rerank-v4.0-fast` from Azure for
 * `cohere/rerank-4-fast`), so it counts under the model requested: one model, one row.
 */
export const countedModelSql = sql<string>`lower(case
  when ${mdlCalls.purpose} in ('embedding', 'rerank') then ${mdlCalls.modelRequested}
  else coalesce(${mdlCalls.modelUsed}, ${mdlCalls.modelRequested})
end)`;

/** A model or provider name: at most 200 characters and no control characters. */
export const boundedName = (value: unknown): string | null =>
  typeof value === "string" && SHORT_TEXT.test(value) ? value : null;

export const settleCallJob = {
  name: "models.settle-call",
  // The lookup may run before OpenRouter has indexed the generation. pg-boss 12
  // backs off from 15 s, doubling with jitter: 8 retries span about one to two
  // hours, then the cost stays pending.
  options: { retryLimit: 8, retryDelay: 15, retryBackoff: true, expireInSeconds: 60 },
} as const satisfies { name: string; options: JobOptions };

// OpenRouter's generation stats lag the end of the stream by a few seconds.
const SETTLE_DELAY_SECONDS = 10;

const current = (column: AnyPgColumn): SQL => sql`${sql.identifier("mdl_calls")}.${sql.identifier(column.name)}`;
const proposed = (column: AnyPgColumn): SQL => sql`excluded.${sql.identifier(column.name)}`;
const keep = (column: AnyPgColumn): SQL => sql`coalesce(${current(column)}, ${proposed(column)})`;

/**
 * Writes step rows, merging with any row already there. Settlement and the
 * resolve job may write the same row in either order, so every column only
 * moves forward: values already written are kept, the outcome leaves `started`
 * once, and the cost state goes from `pending` to `known` or `unavailable`,
 * with `known` always winning.
 */
export async function upsertCalls(db: Executor, rows: CallRow[]): Promise<void> {
  if (rows.length === 0) return;
  const { outcome, costState } = mdlCalls;
  await db
    .insert(mdlCalls)
    .values(rows)
    .onConflictDoUpdate({
      target: [mdlCalls.turnId, mdlCalls.step],
      set: {
        outcome: sql`case when ${current(outcome)} = 'started' then ${proposed(outcome)} else ${current(outcome)} end`,
        costState: sql`case
          when 'known' in (${current(costState)}, ${proposed(costState)}) then 'known'
          when ${current(costState)} = 'pending' then ${proposed(costState)}
          else ${current(costState)} end`,
        modelUsed: keep(mdlCalls.modelUsed),
        providerName: keep(mdlCalls.providerName),
        generationId: keep(mdlCalls.generationId),
        inputTokens: keep(mdlCalls.inputTokens),
        outputTokens: keep(mdlCalls.outputTokens),
        costUsd: keep(mdlCalls.costUsd),
        errorCode: keep(mdlCalls.errorCode),
        settledAt: keep(mdlCalls.settledAt),
        durationMs: keep(mdlCalls.durationMs),
        firstTokenMs: keep(mdlCalls.firstTokenMs),
      },
    });
}

/** Queues the resolve job for each step; a failure is logged with ids and a code only. */
export async function queueSettle(turnId: string, steps: { step: number; generationId: string }[]): Promise<void> {
  for (const { step, generationId } of steps) {
    try {
      await sendJob(settleCallJob.name, { turnId, step, generationId }, { startAfterSeconds: SETTLE_DELAY_SECONDS });
    } catch (error) {
      console.error(`Model call ${turnId} step ${step} could not be queued for settlement: ${safeErrorCode(error)}`);
    }
  }
}

/** Records an event; neither a failed write nor an invalid record stops the rest of settlement. */
export async function safeRecord(event: EventInput, db: Executor): Promise<void> {
  try {
    await record(event, db);
  } catch (error) {
    console.error(`Could not record event ${event.code} for ${event.subjectType} ${event.subjectId}: ${safeErrorCode(error)}`);
  }
}
