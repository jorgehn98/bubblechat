import { APICallError } from "ai";

import { safeErrorCode } from "@/platform/db";

/** No OpenRouter key is configured. Thrown before anything is written or called. */
export class MissingApiKeyError extends Error {
  readonly code = "models.missing_api_key";
  constructor() {
    super("No OpenRouter API key is configured");
    this.name = "MissingApiKeyError";
  }
}

/**
 * A model call failed upstream. `code` is safe to log and store: an HTTP status
 * (`http_429`) or a code, never the provider's message, which may echo the prompt.
 */
export class ModelCallError extends Error {
  constructor(readonly code: string) {
    super(`Model call failed: ${code}`);
    this.name = "ModelCallError";
  }
}

/**
 * A database operation of `forgetConversations` failed. It carries only the SQLSTATE or error code and no
 * cause: Drizzle's message holds the query's parameters, and the panel logs what an action throws.
 */
export class ModelsStoreError extends Error {
  constructor(readonly code: string) {
    super(`Models store failed: ${code}`);
    this.name = "ModelsStoreError";
  }
}

const SAFE_CODE = /^[A-Za-z0-9_.-]{1,64}$/;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A loggable code for a model or transport error. It always fits the id pattern of events, or is `unknown`. */
export function modelErrorCode(error: unknown): string {
  let code: string;
  if (APICallError.isInstance(error) && error.statusCode !== undefined) code = `http_${error.statusCode}`;
  // Errors OpenRouter sends inside an open stream are objects with a numeric code.
  else if (isRecord(error) && typeof error.code === "number") code = `upstream_${error.code}`;
  else code = safeErrorCode(error);
  return SAFE_CODE.test(code) ? code : "unknown";
}