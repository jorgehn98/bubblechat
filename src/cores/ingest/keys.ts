import { createHash, randomBytes } from "node:crypto";

import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

import { record } from "@/platform/audit";
import { getDb, isForeignKeyViolation } from "@/platform/db";
import { actorOf, assertAdmin, ConflictError, isUuid, NotFoundError, type Scope } from "@/platform/domain";

import { ingEndpoints } from "./schema";

const KEY_PREFIX = "bcing_";
const KEY_BYTES = 32;
/** The prefix and 32 bytes in base64url. */
const KEY_PATTERN = /^bcing_[A-Za-z0-9_-]{43}$/;
/** What is kept of a key to recognise it: `bcing_` and its first 6 random characters. */
const STORED_PREFIX_LENGTH = 12;

export interface IngestKey {
  status: "active" | "revoked";
  prefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

const newKey = () => {
  const key = KEY_PREFIX + randomBytes(KEY_BYTES).toString("base64url");
  return { key, keyHash: hashOf(key), prefix: key.slice(0, STORED_PREFIX_LENGTH) };
};

const keySubject = (id: string, clientId: string) => ({ type: "ingest_key", id, clientId });

/**
 * Creates the client's ingest key, or a new one over a revoked key. The return value is the only place the key
 * ever exists in plain text. ConflictError("key_exists") if the client has an active key, NotFoundError if the
 * client does not exist.
 */
export async function createIngestKey(scope: Scope, clientId: string): Promise<{ key: string }> {
  assertAdmin(scope);
  if (!isUuid(clientId)) throw new NotFoundError();
  const { key, keyHash, prefix } = newKey();
  try {
    await getDb().transaction(async (tx) => {
      const [row] = await tx
        .insert(ingEndpoints)
        .values({ clientId, keyHash, prefix })
        .onConflictDoUpdate({
          target: ingEndpoints.clientId,
          set: { keyHash, prefix, createdAt: sql`now()`, lastUsedAt: null, revokedAt: null },
          setWhere: isNotNull(ingEndpoints.revokedAt),
        })
        .returning({ id: ingEndpoints.id });
      if (!row) throw new ConflictError("key_exists");
      await record(actorOf(scope), keySubject(row.id, clientId), { action: "ingest.key_create", fields: ["key"] }, tx);
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new NotFoundError();
    throw error;
  }
  return { key };
}

/** Replaces the client's active key: the old one stops working at once. NotFoundError if there is no active key. */
export async function regenerateIngestKey(scope: Scope, clientId: string): Promise<{ key: string }> {
  assertAdmin(scope);
  if (!isUuid(clientId)) throw new NotFoundError();
  const { key, keyHash, prefix } = newKey();
  await getDb().transaction(async (tx) => {
    const [row] = await tx
      .update(ingEndpoints)
      .set({ keyHash, prefix, createdAt: sql`now()`, lastUsedAt: null })
      .where(and(eq(ingEndpoints.clientId, clientId), isNull(ingEndpoints.revokedAt)))
      .returning({ id: ingEndpoints.id });
    if (!row) throw new NotFoundError();
    await record(actorOf(scope), keySubject(row.id, clientId), { action: "ingest.key_regenerate", fields: ["key"] }, tx);
  });
  return { key };
}

/** Revokes the client's key for good. Revoking a revoked key changes nothing; no key at all is NotFoundError. */
export async function revokeIngestKey(scope: Scope, clientId: string): Promise<void> {
  assertAdmin(scope);
  if (!isUuid(clientId)) throw new NotFoundError();
  await getDb().transaction(async (tx) => {
    const [row] = await tx
      .select({ id: ingEndpoints.id, revokedAt: ingEndpoints.revokedAt })
      .from(ingEndpoints)
      .where(eq(ingEndpoints.clientId, clientId))
      .for("update");
    if (!row) throw new NotFoundError();
    if (row.revokedAt) return;
    await tx.update(ingEndpoints).set({ revokedAt: sql`now()` }).where(eq(ingEndpoints.id, row.id));
    await record(actorOf(scope), keySubject(row.id, clientId), { action: "ingest.key_revoke", fields: ["revokedAt"] }, tx);
  });
}

/** The client's key as the panel shows it, never the key or its hash; null if it never had one. */
export async function ingestKeyStatus(scope: Scope, clientId: string): Promise<IngestKey | null> {
  assertAdmin(scope);
  if (!isUuid(clientId)) return null;
  const [row] = await getDb()
    .select({
      prefix: ingEndpoints.prefix,
      createdAt: ingEndpoints.createdAt,
      lastUsedAt: ingEndpoints.lastUsedAt,
      revokedAt: ingEndpoints.revokedAt,
    })
    .from(ingEndpoints)
    .where(eq(ingEndpoints.clientId, clientId));
  return row ? { status: row.revokedAt ? "revoked" : "active", ...row } : null;
}

/** The endpoint an active key opens, or null; the pattern is checked before the database is asked. */
export async function endpointOf(key: string): Promise<{ id: string; clientId: string; keyHash: string } | null> {
  if (!KEY_PATTERN.test(key)) return null;
  const keyHash = hashOf(key);
  const [row] = await getDb()
    .select({ id: ingEndpoints.id, clientId: ingEndpoints.clientId })
    .from(ingEndpoints)
    .where(and(eq(ingEndpoints.keyHash, keyHash), isNull(ingEndpoints.revokedAt)));
  return row ? { ...row, keyHash } : null;
}

/** Whether the key that authenticated a request is still active and is still the row's current key. */
export async function activeEndpoint(endpointId: string, keyHash: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: ingEndpoints.id })
    .from(ingEndpoints)
    .where(and(eq(ingEndpoints.id, endpointId), eq(ingEndpoints.keyHash, keyHash), isNull(ingEndpoints.revokedAt)));
  return row !== undefined;
}

/**
 * Notes use of the key, at most once a minute, so a busy automation does not write the row on every request.
 * Only the authenticated key hash on an active row counts: a rotation or revocation meanwhile writes nothing.
 */
export async function noteUse(endpointId: string, keyHash: string): Promise<void> {
  await getDb()
    .update(ingEndpoints)
    .set({ lastUsedAt: sql`now()` })
    .where(
      and(
        eq(ingEndpoints.id, endpointId),
        eq(ingEndpoints.keyHash, keyHash),
        isNull(ingEndpoints.revokedAt),
        sql`(${ingEndpoints.lastUsedAt} is null or ${ingEndpoints.lastUsedAt} < now() - interval '1 minute')`,
      ),
    );
}
