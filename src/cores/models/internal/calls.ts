import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import type { Executor } from "@/platform/db";
import { safeErrorCode } from "@/platform/db";
import { sendJob, type JobOptions } from "@/platform/jobs";

import { mdlCalls } from "../schema";

export type CallRow = typeof mdlCalls.$inferInsert;

export const GENERATION_ID = /^gen-[0-9A-Za-z-]+$/;

export const settleCallJob = {
  name: "models.settle-call",
  // The lookup may run before OpenRouter has indexed the generation: retry with
  // backoff for about two hours (15 s doubling), then the cost stays pending.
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