import { safeErrorCode } from "@/platform/db";
import { DomainError } from "@/platform/domain";

/**
 * A database operation of this core failed. It carries only the SQLSTATE or error code and no cause: Drizzle's
 * message holds the query's parameters, which here are the text of an analysis.
 */
export class AnalyticsStoreError extends Error {
  constructor(readonly code: string) {
    super(`Analytics store failed: ${code}`);
    this.name = "AnalyticsStoreError";
  }
}

/** Runs a database operation, replacing any error with an AnalyticsStoreError. Domain errors are the caller's answer and pass through. */
export async function guarded<T>(run: () => PromiseLike<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new AnalyticsStoreError(safeErrorCode(error));
  }
}
