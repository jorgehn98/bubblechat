import { PgBoss } from "pg-boss";

import type { Executor } from "@/platform/db/client";
import { safeErrorCode } from "@/platform/db/errors";
import { idRecordSchema, parseRecord, type IdRecord } from "@/platform/events/codes";

import { beat } from "./heartbeat";

/** Handlers receive ids only; they load whatever else they need and must be idempotent. */
export type JobHandler = (data: IdRecord) => Promise<void>;

export interface JobOptions {
  /** Cron expression, evaluated in UTC, to run the job on a schedule. */
  cron?: string;
  retryLimit?: number;
  retryDelay?: number;
  retryBackoff?: boolean;
  expireInSeconds?: number;
  /** How long a completed job stays in the queue tables. */
  deleteAfterSeconds?: number;
}

export interface SendOptions {
  /** Only one queued job per key at a time. */
  singletonKey?: string;
  /** Delay before the job may run, in seconds. */
  startAfterSeconds?: number;
}

type QueueOptions = Required<Omit<JobOptions, "cron">>;

// pg-boss's own queue defaults. Every queue is updated with all of these on
// start, so an option removed from code returns to its default instead of
// keeping whatever an earlier version stored.
const QUEUE_DEFAULTS: QueueOptions = {
  retryLimit: 2,
  retryDelay: 0,
  retryBackoff: false,
  expireInSeconds: 900,
  deleteAfterSeconds: 7 * 24 * 3600,
};

interface JobsState {
  jobs: Map<string, { handler: JobHandler; options: JobOptions }>;
  boss?: PgBoss;
}

// Next.js may load this module more than once (instrumentation and route
// bundles), so the registry and the running instance live on globalThis:
// a route calling sendJob must find the instance that instrumentation started.
const STATE_KEY = Symbol.for("bubblechat.platform.jobs");

function state(): JobsState {
  const holder = globalThis as { [STATE_KEY]?: JobsState };
  holder[STATE_KEY] ??= { jobs: new Map() };
  return holder[STATE_KEY];
}

export const HEARTBEAT_JOB = "platform.heartbeat";

/** Declares a job and its handler. Call before starting; a second call with the same name replaces it. */
export function registerJob(name: string, handler: JobHandler, options: JobOptions = {}): void {
  if (state().boss) throw new Error(`Register job ${name} before the job queue starts`);
  state().jobs.set(name, { handler, options });
}

/** Queues a job. The payload holds ids, numbers and booleans only, never personal data. */
export async function sendJob(name: string, data: IdRecord = {}, options: SendOptions = {}): Promise<string | null> {
  const payload = parseRecord(idRecordSchema, data, `payload of job ${name}`);
  const boss = state().boss;
  if (!boss) throw new Error("The job queue is not running");
  return boss.send(name, payload, {
    singletonKey: options.singletonKey,
    startAfter: options.startAfterSeconds,
  });
}

/**
 * Runs a handler on a job's payload. Only the job name, its id and an error
 * code reach the log, and the error pg-boss stores as the job's output carries
 * the code alone: messages can hold query parameters, that is, personal data.
 */
async function runJob(name: string, jobId: string, data: unknown, handler: JobHandler): Promise<void> {
  // Scheduled jobs and sendJob without data arrive with null.
  const payload = idRecordSchema.safeParse(data ?? {});
  if (!payload.success) {
    console.error(`Job ${name} ${jobId} rejected: invalid_payload`);
    throw new Error(`Job ${name} failed: invalid_payload`);
  }
  try {
    await handler(payload.data);
  } catch (error) {
    const code = safeErrorCode(error);
    console.error(`Job ${name} ${jobId} failed: ${code}`);
    // No cause on purpose: pg-boss serialises the error, cause included, into the job's output.
    // oxlint-disable-next-line eslint/preserve-caught-error
    throw new Error(`Job ${name} failed: ${code}`);
  }
}

async function openBoss(url: string, mode: "worker" | "send-only"): Promise<PgBoss> {
  const sendOnly = mode === "send-only";
  const boss = new PgBoss({
    connectionString: url,
    application_name: sendOnly ? "bubblechat-sender" : "bubblechat-worker",
    // A send-only process neither creates scheduled jobs nor maintains the queues.
    schedule: !sendOnly,
    supervise: !sendOnly,
  });
  boss.on("error", (error) => console.error(`Job queue error: ${safeErrorCode(error)}`));
  await boss.start();
  return boss;
}

async function ensureQueues(boss: PgBoss, jobs: JobsState["jobs"]): Promise<void> {
  for (const [name, { options }] of jobs) {
    const queueOptions: QueueOptions = {
      retryLimit: options.retryLimit ?? QUEUE_DEFAULTS.retryLimit,
      retryDelay: options.retryDelay ?? QUEUE_DEFAULTS.retryDelay,
      retryBackoff: options.retryBackoff ?? QUEUE_DEFAULTS.retryBackoff,
      expireInSeconds: options.expireInSeconds ?? QUEUE_DEFAULTS.expireInSeconds,
      deleteAfterSeconds: options.deleteAfterSeconds ?? QUEUE_DEFAULTS.deleteAfterSeconds,
    };
    // createQueue ignores options when the queue exists; updateQueue applies the current ones.
    await boss.createQueue(name, queueOptions);
    await boss.updateQueue(name, queueOptions);
  }
}

/**
 * Starts pg-boss as the worker: creates and updates the queues of the
 * registered jobs, works them, (re)creates their schedules, drops schedules no
 * registered job owns any more, and sends a first heartbeat so a fresh boot is
 * healthy within seconds instead of at the next scheduled minute.
 */
export async function startWorker({ url, db }: { url: string; db: Executor }): Promise<void> {
  const current = state();
  if (current.boss) throw new Error("The job queue is already running");

  const jobs = new Map(current.jobs);
  jobs.set(HEARTBEAT_JOB, {
    handler: () => beat(db),
    options: { cron: "* * * * *", retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 3600 },
  });

  const boss = await openBoss(url, "worker");
  try {
    await ensureQueues(boss, jobs);
    for (const [name, { handler, options }] of jobs) {
      await boss.work(name, async (batch) => {
        for (const job of batch) await runJob(name, job.id, job.data, handler);
      });
      if (options.cron) await boss.schedule(name, options.cron, null, { tz: "UTC" });
    }
    for (const schedule of await boss.getSchedules()) {
      const owned = schedule.key === "" && jobs.get(schedule.name)?.options.cron !== undefined;
      if (!owned) await boss.unschedule(schedule.name, schedule.key);
    }
    await boss.send(HEARTBEAT_JOB);
  } catch (error) {
    await boss.stop({ graceful: false });
    throw error;
  }
  current.boss = boss;
}

/**
 * Starts pg-boss in send-only mode, for a web process whose jobs run in a
 * separate worker process: sendJob works, but nothing is worked, scheduled or
 * supervised here, and no heartbeat is written. Queues of the registered jobs
 * are created so a send before the worker's first start does not fail.
 */
export async function startSender({ url }: { url: string }): Promise<void> {
  const current = state();
  if (current.boss) throw new Error("The job queue is already running");
  const boss = await openBoss(url, "send-only");
  try {
    await ensureQueues(boss, current.jobs);
  } catch (error) {
    await boss.stop({ graceful: false });
    throw error;
  }
  current.boss = boss;
}

/** Stops fetching jobs, lets running ones finish up to `timeoutMs`, and closes the pool. */
export async function stopWorker({ timeoutMs = 20_000 }: { timeoutMs?: number } = {}): Promise<void> {
  const current = state();
  const boss = current.boss;
  current.boss = undefined;
  await boss?.stop({ graceful: true, timeout: timeoutMs });
}