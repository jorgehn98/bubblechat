import { purgeExpired as purgeAlerts } from "@/cores/alerts";
import { purgeExpired as purgeConversations } from "@/cores/conversations";
import { purgeExpired as purgeLeads } from "@/cores/leads";
import { safeErrorCode } from "@/platform/db";
import type { JobOptions } from "@/platform/jobs";

import { noteEvent } from "./events";

export const purgeDueJob = {
  name: "privacy.purge-due",
  // Daily at 03:15 UTC. No retries: the next day takes up what is left, and a retry would only repeat the failing batch.
  options: { cron: "15 3 * * *", retryLimit: 0, expireInSeconds: 1800 },
} as const satisfies { name: string; options: JobOptions };

/** The batch size of every purge, the largest they accept. */
const BATCH = 500;

/** How long each purge runs before it leaves the rest for the next day. */
const DEFAULT_BUDGET_MS = 5 * 60 * 1000;

export interface PurgeDueOptions {
  /** Time each purge may keep going; 5 minutes by default. A test shortens it. */
  budgetMs?: number;
  /** Counts what the purge would delete now, with its own predicate: nothing is deleted or recorded. */
  dryRun?: boolean;
}

export interface PurgeDueResult {
  conversations: number;
  leads: number;
  alerts: number;
  /** False when a step ran out of time and left rows for the next run. */
  complete: boolean;
}

/** Thrown after the failure is recorded, so the job shows as failed. Carries the first step that failed and what was deleted: no rows, no cause. */
export class PurgeFailedError extends Error {
  readonly code = "purge_failed";
  constructor(
    readonly step: string,
    readonly counts: PurgeDueResult,
  ) {
    super(`Purge failed at ${step}`);
    this.name = "PurgeFailedError";
  }
}

/** What one purge has done so far: kept as it goes, so a batch that fails does not take the earlier ones' count with it. */
interface Progress {
  deleted: number;
  /** True once a batch came back with less than a full batch: nothing is left. */
  done: boolean;
}

/** Calls a purge batch after batch until it returns less than a full batch, or the time is up. */
async function drain(purge: (input: { limit: number }) => Promise<{ deleted: number }>, budgetMs: number, progress: Progress): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    const batch = await purge({ limit: BATCH });
    progress.deleted += batch.deleted;
    if (batch.deleted < BATCH) {
      progress.done = true;
      return;
    }
  }
}

/**
 * The daily retention purge (PRV-D2): conversations past their bot's period and expired empty sessions,
 * then leads past theirs, then the operator's alerts past their 90 days, each in batches of 500 until nothing
 * is left or its 5 minutes run out. Records `privacy.purged` with the counts, or `privacy.purge_failed`
 * (and fails the job) with the step, the error code and what was deleted before it failed. A failure in one
 * step does not stop the next, and a failure to record an event neither hides the error nor stops a step. Only counts and codes
 * are recorded: the rows deleted are not named. Returns the same counts; with `dryRun` they are what is
 * due now. The daily job and the CLI both call it, and two runs at once are safe: each skips the rows the
 * other holds.
 */
export async function purgeDue({ budgetMs = DEFAULT_BUDGET_MS, dryRun = false }: PurgeDueOptions = {}): Promise<PurgeDueResult> {
  if (dryRun) {
    const [conversations, leads, alerts] = await Promise.all([
      purgeConversations({ countOnly: true }),
      purgeLeads({ countOnly: true }),
      purgeAlerts({ countOnly: true }),
    ]);
    return { conversations: conversations.due, leads: leads.due, alerts: alerts.due, complete: true };
  }
  const counts = { conversations: 0, leads: 0, alerts: 0, complete: true };
  let failed: string | undefined;
  for (const [step, purge] of [["conversations", purgeConversations], ["leads", purgeLeads], ["alerts", purgeAlerts]] as const) {
    const progress: Progress = { deleted: 0, done: false };
    try {
      await drain(purge, budgetMs, progress);
      counts.complete &&= progress.done;
    } catch (error) {
      failed ??= step;
      // A step that failed did not finish: the batches before the failing one are counted, and the rest is for the next day.
      counts.complete = false;
      counts[step] = progress.deleted;
      await noteEvent({ level: "error", code: "privacy.purge_failed", data: { step, code: safeErrorCode(error), ...counts } });
    }
    counts[step] = progress.deleted;
  }
  if (failed !== undefined) throw new PurgeFailedError(failed, counts);
  await noteEvent({ level: "info", code: "privacy.purged", data: counts });
  return counts;
}
