export async function register() {
  // Node-only startup code lives in its own module so the Edge build never sees it.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startNodeServer } = await import("./platform/config/startup");
    await startNodeServer();
  }
}
