import { purgeExpiredAudit } from "@/platform/audit";
import { getDb, MigrationBlockedError, runMigrations, safeErrorCode } from "@/platform/db";
import { purgeExpiredEvents } from "@/platform/events";
import { clientIpChannelInstalled, closeAllConnections, closeStalledConnections, endDrain, trackConnections } from "@/platform/http";
import { registerJob, startSender, startWorker, stopFetching } from "@/platform/jobs";

import { getEnv, InvalidEnvError } from "./env";

const STALLED_CONNECTIONS_GRACE_MS = 10_000;
// Between the drain signal and closing what is left: time for the turns it cut to store their partial answer and
// queue its settlement. Count it in the orchestrator's grace period (docs/guides/deploy.md).
const ABORT_SETTLE_MS = 5_000;

/**
 * Runs once when the Node.js server starts, before it handles requests:
 * validate the configuration, migrate the database, start the job queue.
 * Core jobs must be registered (registerJob) before this runs. Next.js logs an
 * error thrown from instrumentation but keeps serving, so any failure here
 * ends the process instead of serving with a broken setup. Only the stage and
 * an error code are logged, except for the errors written here for the operator:
 * other messages can carry connection details or query parameters.
 */
export async function startNodeServer(): Promise<void> {
  let stage = "configuration";
  trackConnections();
  try {
    const env = getEnv();
    // Without the preload, x-forwarded-for is whatever the client sends, and the sign-in
    // rate limit would trust it. Development servers are local, so only production refuses.
    if (process.env.NODE_ENV === "production" && !env.BUBBLECHAT_CLIENT_IP_HEADER && !clientIpChannelInstalled()) {
      throw new InvalidEnvError([
        "BUBBLECHAT_CLIENT_IP_HEADER: unset, and the client IP preload is not loaded. Start the server with " +
          "node --import ./cli/client-ip-preload.mjs server.js (the Docker image does), or name a header your reverse proxy sets",
      ]);
    }

    stage = "migrations";
    await runMigrations(env.DATABASE_URL);

    stage = "job queue";
    if (!env.BUBBLECHAT_WORKER_ENABLED) {
      await startSender({ url: env.DATABASE_URL });
      console.warn("Job worker disabled: jobs are only queued here; a worker process must run them.");
    } else {
      registerJob(
        "platform.purge-logs",
        async () => {
          await purgeExpiredEvents();
          await purgeExpiredAudit();
        },
        { cron: "17 3 * * *" },
      );
      await startWorker({ url: env.DATABASE_URL, db: getDb() });
    }

    // On SIGTERM Next.js still answers the requests in progress, and exits once its HTTP server has
    // closed. Those requests may queue jobs (a contact's delivery, a call's cost), so the queue only
    // stops taking work here: the exit closes it. Jobs are idempotent and pg-boss retries one cut short.
    // Timers keep the stop inside the orchestrator's grace period, so the app ends it and not SIGKILL:
    // - Node stops checking header and request timeouts once the HTTP server closes, so a request sent only
    //   in part would hold the stop. After a short wait for requests still arriving, those connections are cut.
    // - After the drain time the drain signal fires: a turn still running aborts its model call, stores the partial
    //   answer as incomplete and ends its stream, so its connection closes by itself (an agent turn combines the
    //   signal with its request's). Closing the connection first would make Next.js exit before the turn saves.
    //   What is still open a moment later is destroyed.
    const drainMs = env.BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS * 1000;
    process.once("SIGTERM", () => {
      setTimeout(closeStalledConnections, STALLED_CONNECTIONS_GRACE_MS).unref();
      setTimeout(endDrain, drainMs).unref();
      setTimeout(closeAllConnections, drainMs + ABORT_SETTLE_MS).unref();
      stopFetching().catch((error: unknown) => console.error(`Job queue did not stop cleanly: ${safeErrorCode(error)}`));
    });
  } catch (error) {
    if (error instanceof InvalidEnvError || error instanceof MigrationBlockedError) console.error(error.message);
    else console.error(`Startup failed during ${stage}: ${safeErrorCode(error)}`);
    process.exit(1);
  }
}