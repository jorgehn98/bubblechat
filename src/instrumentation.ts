export async function register() {
  // Node-only startup code lives in its own module so the Edge build never sees it.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { registerJob } = await import("./platform/jobs");
      const { resolveCall, settleCallJob } = await import("./cores/models");
      // Core jobs are registered here, before the queue starts: the platform cannot import cores.
      registerJob(settleCallJob.name, resolveCall, settleCallJob.options);

      const { startNodeServer } = await import("./platform/config/startup");
      await startNodeServer();
    } catch (error) {
      // startNodeServer exits on its own failures; this covers failing to load it or to register jobs.
      console.error(`Startup failed: ${error instanceof Error ? error.name : "unknown"}`);
      process.exit(1);
    }
  }
}