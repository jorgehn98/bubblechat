import { asc, gt, inArray } from "drizzle-orm";

import { existingIds } from "@/cores/conversations";
import { safeErrorCode, getDb } from "@/platform/db";
import { record } from "@/platform/events";
import type { JobOptions } from "@/platform/jobs";

import { anaAnalyses } from "../schema";
import { guarded } from "./errors";

export const purgeOrphansJob = {
  name: "analytics.purge-orphans",
  // Daily at 03:30 UTC, after the retention purge of 03:15. No retries: the next day takes up what is left.
  options: { cron: "30 3 * * *", retryLimit: 0, expireInSeconds: 1800 },
} as const satisfies { name: string; options: JobOptions };

/** Rows asked about at once: what `conversations.existingIds` takes. */
const BATCH = 500;
const DEFAULT_BUDGET_MS = 5 * 60 * 1000;

export interface PurgeOrphansOptions {
  /** Time the sweep may keep going; 5 minutes by default. A test shortens it. */
  budgetMs?: number;
}

/**
 * Deletes the analyses whose conversation no longer exists (ANA-D5). `conversations.purgeExpired` returns a count,
 * not ids, so this core asks `existingIds` about its own rows, 500 at a time in the order of their ids, and deletes
 * the ones it does not name. A conversation never comes back, so a row that is an orphan stays one. When the
 * time is up the rest waits for the next day. Records `analytics.orphans_purged` with the count when it deleted
 * any, or `analytics.purge_failed` with a code (and fails the job). Ids and counts only.
 */
export async function purgeOrphans({ budgetMs = DEFAULT_BUDGET_MS }: PurgeOrphansOptions = {}): Promise<{ checked: number; deleted: number }> {
  const deadline = Date.now() + budgetMs;
  let checked = 0;
  let deleted = 0;
  let after: string | undefined;
  try {
    while (Date.now() < deadline) {
      const batch = await guarded(() =>
        getDb().select({ id: anaAnalyses.conversationId }).from(anaAnalyses).where(after === undefined ? undefined : gt(anaAnalyses.conversationId, after)).orderBy(asc(anaAnalyses.conversationId)).limit(BATCH),
      );
      if (batch.length === 0) break;
      checked += batch.length;
      after = batch.at(-1)?.id;
      const alive = new Set(await existingIds(batch.map((row) => row.id)));
      const gone = batch.map((row) => row.id).filter((id) => !alive.has(id));
      if (gone.length > 0) {
        const removed = await guarded(() => getDb().delete(anaAnalyses).where(inArray(anaAnalyses.conversationId, gone)).returning({ id: anaAnalyses.conversationId }));
        deleted += removed.length;
      }
      if (batch.length < BATCH) break;
    }
  } catch (error) {
    await record({ level: "error", code: "analytics.purge_failed", data: { errorCode: safeErrorCode(error), checked, deleted } });
    throw error;
  }
  if (deleted > 0) await record({ level: "info", code: "analytics.orphans_purged", data: { deleted } });
  return { checked, deleted };
}
