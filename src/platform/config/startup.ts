import { purgeExpiredAudit } from "@/platform/audit";
import { getDb, runMigrations } from "@/platform/db";
import { purgeExpiredEvents } from "@/platform/events";
import { registerJob, startWorker, stopWorker } from "@/platform/jobs";

import { getEnv, InvalidEnvError, type Env } from "./env";

/**
 * Runs once when the Node.js server starts, before it handles requests:
 * validate the configuration, migrate the database, start the job worker.
 * Next.js logs an error thrown from instrumentation but keeps serving, so any
 * failure here ends the process instead of serving with a broken setup.
 */
export async function startNodeServer(): Promise<void> {
  let env: Env;
  try {
    env = getEnv();
  } catch (error) {
    if (!(error instanceof InvalidEnvError)) throw error;
    console.error(error.message);
    process.exit(1);
  }

  try {
    await runMigrations(env.DATABASE_URL);
  } catch (error) {
    console.error("Database migrations failed:", (error as Error).message);
    process.exit(1);
  }

  if (!env.BUBBLECHAT_WORKER_ENABLED) {
    console.warn("Job worker disabled by BUBBLECHAT_WORKER_ENABLED=false; /healthz reports it as stale.");
    return;
  }

  registerJob(
    "platform.purge-logs",
    async () => {
      await purgeExpiredEvents();
      await purgeExpiredAudit();
    },
    { cron: "17 3 * * *" },
  );

  try {
    await startWorker({ url: env.DATABASE_URL, db: getDb() });
  } catch (error) {
    console.error("Job worker failed to start:", (error as Error).message);
    process.exit(1);
  }

  // Next.js exits on SIGTERM once its HTTP server has closed, which may come
  // before this finishes; jobs are idempotent and pg-boss retries one cut short.
  process.once("SIGTERM", () => {
    stopWorker().catch((error: unknown) => console.error("Job worker did not stop cleanly:", error));
  });
}