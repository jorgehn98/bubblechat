import { PgBoss } from "pg-boss";

import type { Db } from "@/platform/db/client";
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

interface JobsState {
  jobs: Map<string, { handler: JobHandler; options: JobOptions }>;
  boss?: PgBoss;
}

// Next.js may load this module more than once (instrumentation and route
// bundles), so the registry and the running instance live on globalThis:
// a route calling sendJob must find the worker that instrumentation started.
const STATE_KEY = Symbol.for("bubblechat.platform.jobs");

function state(): JobsState {
  const holder = globalThis as { [STATE_KEY]?: JobsState };
  holder[STATE_KEY] ??= { jobs: new Map() };
  return holder[STATE_KEY];
}

export const HEARTBEAT_JOB = "platform.heartbeat";

/** Declares a job and its handler. Call before startWorker; a second call with the same name replaces it. */
export function registerJob(name: string, handler: JobHandler, options: JobOptions = {}): void {
  if (state().boss) throw new Error(`Register job ${name} before the worker starts`);
  state().jobs.set(name, { handler, options });
}

/** Queues a job. The payload holds ids, numbers and booleans only, never personal data. */
export async function sendJob(name: string, data: IdRecord = {}, options: SendOptions = {}): Promise<string | null> {
  const payload = parseRecord(idRecordSchema, data, `payload of job ${name}`);
  const boss = state().boss;
  if (!boss) throw new Error("The job worker is not running");
  return boss.send(name, payload, {
    singletonKey: options.singletonKey,
    startAfter: options.startAfterSeconds,
  });
}

/**
 * Starts pg-boss on the database, creates the queues of the registered jobs,
 * their workers and schedules, and sends a first heartbeat so a fresh boot is
 * healthy within seconds instead of at the next scheduled minute.
 */
export async function startWorker({ url, db }: { url: string; db: Db }): Promise<void> {
  const current = state();
  if (current.boss) throw new Error("The job worker is already running");

  const jobs = new Map(current.jobs);
  jobs.set(HEARTBEAT_JOB, {
    handler: () => beat(db),
    options: { cron: "* * * * *", retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 3600 },
  });

  const boss = new PgBoss({ connectionString: url, application_name: "bubblechat-worker" });
  boss.on("error", (error) => console.error("Job worker error:", error.message));
  await boss.start();
  try {
    for (const [name, { handler, options }] of jobs) {
      const { cron, ...queueOptions } = options;
      await boss.createQueue(name, queueOptions);
      await boss.work<IdRecord>(name, async (batch) => {
        for (const job of batch) await handler(job.data);
      });
      if (cron) await boss.schedule(name, cron, null, { tz: "UTC" });
    }
    await boss.send(HEARTBEAT_JOB);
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