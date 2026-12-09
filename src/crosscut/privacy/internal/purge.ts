import { purgeExpired as purgeConversations } from "@/cores/conversations";
import { purgeExpired as purgeLeads } from "@/cores/leads";
import { safeErrorCode } from "@/platform/db";
import { record } from "@/platform/events";
import type { JobOptions } from "@/platform/jobs";

export const purgeDueJob = {
  name: "privacy.purge-due",
  // Daily at 03:15 UTC. No retries: the next day takes up what is left, and a retry would only repeat the failing batch.
  options: { cron: "15 3 * * *", retryLimit: 0, expireInSeconds: 1800 },
} as const satisfies { name: string; options: JobOptions };

/** The batch size of both purges, the largest they accept. */
const BATCH = 500;

/** How long each of the two purges runs before it leaves the rest for the next day. */
const DEFAULT_BUDGET_MS = 5 * 60 * 1000;

export interface PurgeDueOptions {
  /** Time each purge may keep going; 5 minutes by default. A test shortens it. */
  budgetMs?: number;
}

/** Thrown after the failure is recorded, so the job shows as failed. Carries the step only. */
class PurgeFailedError extends Error {
  readonly code = "purge_failed";
  constructor(readonly step: string) {
    super(`Purge failed at ${step}`);
    this.name = "PurgeFailedError";
  }
}

/** Calls a purge batch after batch until it returns less than a full batch, or the time is up. */
async function drain(purge: (input: { limit: number }) => Promise<{ deleted: number }>, budgetMs: number): Promise<{ deleted: number; complete: boolean }> {
  const deadline = Date.now() + budgetMs;
  let deleted = 0;
  while (Date.now() < deadline) {
    const batch = await purge({ limit: BATCH });
    deleted += batch.deleted;
    if (batch.deleted < BATCH) return { deleted, complete: true };
  }
  return { deleted, complete: false };
}

/**
 * The daily retention purge (PRV-D2): conversations past their bot's period and expired empty sessions,
 * then leads past theirs, each in batches of 500 until nothing is left or its 5 minutes run out. Records
 * `privacy.purged` with the counts, or `privacy.purge_failed` (and fails the job) with the step and the
 * error code. A failure in the conversations does not stop the leads. Only counts and codes are
 * recorded: the rows deleted are not named.
 */
export async function purgeDue({ budgetMs = DEFAULT_BUDGET_MS }: PurgeDueOptions = {}): Promise<void> {
  const counts = { conversations: 0, leads: 0, complete: true };
  let failed: string | undefined;
  for (const [step, purge] of [["conversations", purgeConversations], ["leads", purgeLeads]] as const) {
    try {
      const done = await drain(purge, budgetMs);
      counts[step] = done.deleted;
      counts.complete &&= done.complete;
    } catch (error) {
      failed ??= step;
      await record({ level: "error", code: "privacy.purge_failed", data: { step, code: safeErrorCode(error), ...counts } });
    }
  }
  if (failed !== undefined) throw new PurgeFailedError(failed);
  await record({ level: "info", code: "privacy.purged", data: counts });
}
