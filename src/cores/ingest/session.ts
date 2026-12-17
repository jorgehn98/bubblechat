import { clientStatus } from "@/cores/clients";
import { safeErrorCode } from "@/platform/db";
import { DomainError, type ClientCredential } from "@/platform/domain";
import { record as recordEvent } from "@/platform/events";
import { createFixedWindowLimiter } from "@/platform/rate-limit";

import { activeEndpoint, endpointOf, noteUse } from "./keys";

const MAX_REQUESTS = 120;
const WINDOW_MS = 60_000;
/** Far above the keys an instance has (one per client); past it the oldest window goes, nobody is refused for room. */
const MAX_KEYS = 10_000;

/**
 * The authenticated caller of an ingest request: its client, its key row and the hash of the key that was
 * presented. The route carries it between `beginIngest` and the command so the core can check the same key
 * is still active; it is never logged or returned in an API response.
 */
export interface IngestSession extends ClientCredential {
  keyHash: string;
}

export type BeginIngestResult =
  | { kind: "ok"; session: IngestSession }
  | { kind: "unauthorized" }
  | { kind: "limited"; retryAfterSeconds: number };

/** The key was valid when the request started but is no longer valid (rotated, revoked or its client archived). */
export class IngestUnauthorizedError extends DomainError {
  constructor() {
    super("unauthorized");
  }
}

let limiter = createFixedWindowLimiter({ max: MAX_REQUESTS, windowMs: WINDOW_MS, maxKeys: MAX_KEYS });

/** Test only: drops every counter of the ingest limit. */
export function resetIngestLimits(): void {
  limiter = createFixedWindowLimiter({ max: MAX_REQUESTS, windowMs: WINDOW_MS, maxKeys: MAX_KEYS });
}

/**
 * Opens an ingest request: checks the key and the client's state, applies the per-key limit and notes the key's
 * use at most once a minute. It takes no Scope: the key is the credential. A missing, malformed, unknown or
 * revoked key, or one of an archived client, all get the same `unauthorized`. Nothing of the key reaches a log.
 */
export async function beginIngest({ key }: { key: string }): Promise<BeginIngestResult> {
  const endpoint = await endpointOf(key);
  if (!endpoint || (await clientStatus(endpoint.clientId)) !== "active") return { kind: "unauthorized" };

  const refused = limiter.take(endpoint.id);
  if (refused) {
    if (refused.first) {
      await recordEvent({
        level: "warn",
        code: "ingest.rate_limited",
        clientId: endpoint.clientId,
        subjectType: "ingest_key",
        subjectId: endpoint.id,
      });
    }
    return { kind: "limited", retryAfterSeconds: refused.retryAfterSeconds };
  }

  // The request is already past authentication: a failed note must not refuse it or make the automation retry.
  try {
    await noteUse(endpoint.id, endpoint.keyHash);
  } catch (error) {
    console.error(`Could not note an ingest key use: ${safeErrorCode(error)}`);
  }
  return { kind: "ok", session: { clientId: endpoint.clientId, keyId: endpoint.id, keyHash: endpoint.keyHash } };
}

/** Rechecks the key row, its hash and the client just before a command writes for the session. */
export async function sessionIsActive(session: IngestSession): Promise<boolean> {
  if (!(await activeEndpoint(session.keyId, session.keyHash))) return false;
  return (await clientStatus(session.clientId)) === "active";
}
