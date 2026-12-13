import { createHash, randomBytes } from "node:crypto";

import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

import { record } from "@/platform/audit";
import { getDb, isForeignKeyViolation } from "@/platform/db";
import { actorOf, assertAdmin, ConflictError, isUuid, NotFoundError, type Scope } from "@/platform/domain";

import { alrEndpoints } from "./schema";

const KEY_PREFIX = "bcalr_";
const KEY_BYTES = 32;
/** The prefix and 32 bytes in base64url. */
const KEY_PATTERN = /^bcalr_[A-Za-z0-9_-]{43}$/;
/** What is kept of a key to recognise it: `bcalr_` and its first 6 random characters. */
const STORED_PREFIX_LENGTH = 12;

export interface AlertKey {
  status: "active" | "revoked";
  prefix: string;
  createdAt: Date;
  lastReceivedAt: Date | null;
  revokedAt: Date | null;
}

const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

const newKey = () => {
  const key = KEY_PREFIX + randomBytes(KEY_BYTES).toString("base64url");
  return { key, keyHash: hashOf(key), prefix: key.slice(0, STORED_PREFIX_LENGTH) };
};

const keySubject = (id: string, clientId: string) => ({ type: "alert_key", id, clientId });

/**
 * Creates the client's alerts key, or a new one over a revoked key. The return value is the only place the key
 * ever exists in plain text. ConflictError("key_exists") if the client has an active key, NotFoundError if the
 * client does not exist.
 */
export async function createAlertKey(scope: Scope, clientId: string): Promise<{ key: string }> {
  assertAdmin(scope);
  if (!isUuid(clientId)) throw new NotFoundError();
  const { key, keyHash, prefix } = newKey();
  try {
    await getDb().transaction(async (tx) => {
      const [row] = await tx
        .insert(alrEndpoints)
        .values({ clientId, keyHash, prefix })
        .onConflictDoUpdate({
          target: alrEndpoints.clientId,
          set: { keyHash, prefix, createdAt: sql`now()`, lastReceivedAt: null, revokedAt: null },
          setWhere: isNotNull(alrEndpoints.revokedAt),
        })
        .returning({ id: alrEndpoints.id });
      if (!row) throw new ConflictError("key_exists");
      await record(actorOf(scope), keySubject(row.id, clientId), { action: "alerts.key_create", fields: ["key"] }, tx);
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new NotFoundError();
    throw error;
  }
  return { key };
}

/** Replaces the client's active key: the old one stops working at once. NotFoundError if there is no active key. */
export async function regenerateAlertKey(scope: Scope, clientId: string): Promise<{ key: string }> {
  assertAdmin(scope);
  if (!isUuid(clientId)) throw new NotFoundError();
  const { key, keyHash, prefix } = newKey();
  await getDb().transaction(async (tx) => {
    const [row] = await tx
      .update(alrEndpoints)
      .set({ keyHash, prefix, createdAt: sql`now()`, lastReceivedAt: null })
      .where(and(eq(alrEndpoints.clientId, clientId), isNull(alrEndpoints.revokedAt)))
      .returning({ id: alrEndpoints.id });
    if (!row) throw new NotFoundError();
    await record(actorOf(scope), keySubject(row.id, clientId), { action: "alerts.key_regenerate", fields: ["key"] }, tx);
  });
  return { key };
}

/** Revokes the client's key for good. Revoking a revoked key changes nothing; no key at all is NotFoundError. */
export async function revokeAlertKey(scope: Scope, clientId: string): Promise<void> {
  assertAdmin(scope);
  if (!isUuid(clientId)) throw new NotFoundError();
  await getDb().transaction(async (tx) => {
    const [row] = await tx
      .select({ id: alrEndpoints.id, revokedAt: alrEndpoints.revokedAt })
      .from(alrEndpoints)
      .where(eq(alrEndpoints.clientId, clientId))
      .for("update");
    if (!row) throw new NotFoundError();
    if (row.revokedAt) return;
    await tx.update(alrEndpoints).set({ revokedAt: sql`now()` }).where(eq(alrEndpoints.id, row.id));
    await record(actorOf(scope), keySubject(row.id, clientId), { action: "alerts.key_revoke", fields: ["revokedAt"] }, tx);
  });
}

/** The client's key as the panel shows it, never the key or its hash; null if it never had one. */
export async function alertKeyStatus(scope: Scope, clientId: string): Promise<AlertKey | null> {
  assertAdmin(scope);
  if (!isUuid(clientId)) return null;
  const [row] = await getDb()
    .select({
      prefix: alrEndpoints.prefix,
      createdAt: alrEndpoints.createdAt,
      lastReceivedAt: alrEndpoints.lastReceivedAt,
      revokedAt: alrEndpoints.revokedAt,
    })
    .from(alrEndpoints)
    .where(eq(alrEndpoints.clientId, clientId));
  return row ? { status: row.revokedAt ? "revoked" : "active", ...row } : null;
}

/** The endpoint an active key opens, or null; the pattern is checked before the database is asked. */
export async function endpointOf(key: string): Promise<{ id: string; clientId: string } | null> {
  if (!KEY_PATTERN.test(key)) return null;
  const [row] = await getDb()
    .select({ id: alrEndpoints.id, clientId: alrEndpoints.clientId })
    .from(alrEndpoints)
    .where(and(eq(alrEndpoints.keyHash, hashOf(key)), isNull(alrEndpoints.revokedAt)));
  return row ?? null;
}

/** Notes a reception on the endpoint, at most once a minute, so a busy flow does not write the row on every alert. */
export async function noteReception(endpointId: string): Promise<void> {
  await getDb()
    .update(alrEndpoints)
    .set({ lastReceivedAt: sql`now()` })
    .where(
      and(
        eq(alrEndpoints.id, endpointId),
        sql`(${alrEndpoints.lastReceivedAt} is null or ${alrEndpoints.lastReceivedAt} < now() - interval '1 minute')`,
      ),
    );
}