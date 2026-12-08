import { getEnv, InvalidEnvError } from "./env";

/**
 * Runs once when the Node.js server starts, before it handles requests.
 * Next.js logs an error thrown from instrumentation but keeps serving, so an
 * invalid configuration ends the process here instead.
 */
export function startNodeServer(): void {
  try {
    getEnv();
  } catch (error) {
    if (!(error instanceof InvalidEnvError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
