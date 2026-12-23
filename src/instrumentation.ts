import { safeErrorCode } from "./platform/db/errors";

export async function register() {
  // Node-only startup code lives in its own module so the Edge build never sees it.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    let stage = "loading";
    try {
      const { registerJob } = await import("./platform/jobs");
      const { detectAnomalies, detectAnomaliesJob, provisionAccount, provisionAccountJob, reconcileAll, reconcileAllJob, reconcileClient, reconcileJob, resolveCall, settleCallJob } =
        await import("./cores/models");
      // Core jobs are registered here, before the queue starts: the platform cannot import cores.
      registerJob(settleCallJob.name, resolveCall, settleCallJob.options);
      registerJob(provisionAccountJob.name, provisionAccount, provisionAccountJob.options);
      registerJob(reconcileAllJob.name, () => reconcileAll(), reconcileAllJob.options);
      registerJob(reconcileJob.name, (data) => reconcileClient(data), reconcileJob.options);
      registerJob(detectAnomaliesJob.name, () => detectAnomalies(), detectAnomaliesJob.options);
      const { deliverLead, deliverLeadJob, requeueStuck: requeueStuckLeads, requeueStuckJob: requeueStuckLeadsJob } = await import("./cores/leads");
      registerJob(deliverLeadJob.name, deliverLead, deliverLeadJob.options);
      registerJob(requeueStuckLeadsJob.name, async () => void (await requeueStuckLeads()), requeueStuckLeadsJob.options);
      const { extractJob, extractQueued, ingest, ingestJob, requeueStuck, requeueStuckJob, vacuumChunks, vacuumChunksJob } = await import("./cores/knowledge");
      registerJob(extractJob.name, (data) => extractQueued(data), extractJob.options);
      registerJob(ingestJob.name, (data) => ingest(data), ingestJob.options);
      registerJob(requeueStuckJob.name, async () => void (await requeueStuck()), requeueStuckJob.options);
      registerJob(vacuumChunksJob.name, async () => void (await vacuumChunks()), vacuumChunksJob.options);

      const { refreshMcpJob, refreshMcpServers } = await import("./cores/tools");
      registerJob(refreshMcpJob.name, async () => void (await refreshMcpServers()), refreshMcpJob.options);

      const { closeMonthJob, closePreviousMonth, ensureFxRates, fetchFxJob, fetchFxRates } = await import("./cores/billing");
      registerJob(fetchFxJob.name, async (_data, meta) => void (await fetchFxRates({ meta })), fetchFxJob.options);
      registerJob(closeMonthJob.name, async () => void (await closePreviousMonth()), closeMonthJob.options);
      const { syncJob, syncRailway } = await import("./cores/infra");
      registerJob(syncJob.name, async () => void (await syncRailway()), syncJob.options);
      const { assignRoles, assignRolesJob, ensureCatalogueRoles, purgeStaleImports, purgeStaleImportsJob } = await import("./cores/catalogue");
      registerJob(purgeStaleImportsJob.name, async () => void (await purgeStaleImports()), purgeStaleImportsJob.options);
      registerJob(assignRolesJob.name, async () => void (await assignRoles()), assignRolesJob.options);
      const { analyzeIdle, analyzeIdleJob, purgeOrphans, purgeOrphansJob } = await import("./cores/analytics");
      registerJob(analyzeIdleJob.name, async () => void (await analyzeIdle()), analyzeIdleJob.options);
      registerJob(purgeOrphansJob.name, async () => void (await purgeOrphans()), purgeOrphansJob.options);

      const { purgeDue, purgeDueJob } = await import("./crosscut/privacy");
      registerJob(purgeDueJob.name, async () => void (await purgeDue()), purgeDueJob.options);

      const { startNodeServer } = await import("./platform/config/startup");
      await startNodeServer();

      // After the queue starts, so they can queue a job. Neither throws: a missing rate or a catalogue still without
      // column roles must not stop the server.
      await ensureFxRates();
      await ensureCatalogueRoles();

      stage = "admin bootstrap";
      const [{ bootstrapAdmin }, { getEnv }] = await Promise.all([import("./cores/access"), import("./platform/config/env")]);
      const env = getEnv();
      await bootstrapAdmin(env.ADMIN_EMAIL, env.ADMIN_PASSWORD);
    } catch (error) {
      // startNodeServer exits on its own failures; this covers loading, registering jobs
      // and the admin bootstrap. Only a code is logged
      // (admin_email_taken, a SQLSTATE...), never the email or the password.
      console.error(`Startup failed during ${stage}: ${safeErrorCode(error)}`);
      process.exit(1);
    }
  }
}