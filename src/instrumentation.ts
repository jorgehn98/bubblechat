export async function register() {
  // Node-only startup code lives in its own module so the Edge build never sees it.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { startNodeServer } = await import("./platform/config/startup");
      await startNodeServer();
    } catch (error) {
      // startNodeServer exits on its own failures; this covers failing to load it.
      console.error(`Startup failed: ${error instanceof Error ? error.name : "unknown"}`);
      process.exit(1);
    }
  }
}