import { safeErrorCode } from "@/platform/db";
import { DomainError } from "@/platform/domain";

/**
 * A database operation of the person channels failed. It carries only the SQLSTATE or error code, and no
 * cause: Drizzle's error message holds the query parameters, and a person search's are an email or a phone.
 */
export class LeadsStoreError extends Error {
  constructor(readonly code: string) {
    super(`Leads store failed: ${code}`);
    this.name = "LeadsStoreError";
  }
}

/** Runs a database operation, replacing any error with a LeadsStoreError; domain errors are the caller's answer and pass through. */
export async function guarded<T>(run: () => PromiseLike<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new LeadsStoreError(safeErrorCode(error));
  }
}
