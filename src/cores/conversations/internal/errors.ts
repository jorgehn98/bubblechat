import { safeErrorCode } from "@/platform/db";

/**
 * A database operation of this core failed. It carries only the SQLSTATE or
 * error code, and no cause: Drizzle's error message holds the query parameters
 * (the message text) and the Postgres error the failing row.
 */
export class ConversationsStoreError extends Error {
  constructor(readonly code: string) {
    super(`Conversations store failed: ${code}`);
    this.name = "ConversationsStoreError";
  }
}

/** Runs a database operation, replacing any error with a ConversationsStoreError. */
export async function guarded<T>(run: () => PromiseLike<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new ConversationsStoreError(safeErrorCode(error));
  }
}