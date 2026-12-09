import { createHash, randomBytes } from "node:crypto";

import { and, count, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";

import { record } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, ConflictError, isUuid, NotFoundError, parseInput, type AdminScope, type Scope } from "@/platform/domain";

import { accMcpTokens, accUser } from "./schema";

const TOKEN_PREFIX = "bcmcp_";
const TOKEN_BYTES = 32;
/** The prefix and 32 bytes in base64url. */
const TOKEN_PATTERN = /^bcmcp_[A-Za-z0-9_-]{43}$/;
export const MCP_TOKEN_LIMITS = { active: 10 } as const;
/** What is kept of a token to recognise it: `bcmcp_` and its first 6 random characters. */
const STORED_PREFIX_LENGTH = 12;

const newTokenSchema = z.strictObject({
  name: z.string().trim().min(1, "required").max(60, "too_long"),
  personalData: z.boolean(),
  expiresInDays: z.int().min(1).max(365).optional(),
});

export type NewMcpToken = z.input<typeof newTokenSchema>;

export interface McpToken {
  id: string;
  name: string;
  prefix: string;
  personalData: boolean;
  status: "active" | "revoked" | "expired";
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

export interface McpAccess {
  scope: AdminScope;
  tokenId: string;
  personalData: boolean;
}

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

const tokenSubject = (id: string) => ({ type: "mcp_token", id });

const notRevoked = isNull(accMcpTokens.revokedAt);
const notExpired = or(isNull(accMcpTokens.expiresAt), gt(accMcpTokens.expiresAt, sql`now()`));

/**
 * Creates a read-only token of the MCP surface. The return value is the only
 * place the token ever exists in plain text: only its hash is stored. At most
 * 10 may be active (ConflictError("too_many_tokens")).
 */
export async function createMcpToken(scope: Scope, input: NewMcpToken): Promise<{ id: string; token: string }> {
  assertAdmin(scope);
  const { name, personalData, expiresInDays } = parseInput(newTokenSchema, input);
  const token = TOKEN_PREFIX + randomBytes(TOKEN_BYTES).toString("base64url");
  const id = await getDb().transaction(async (tx) => {
    // Creations queue on the admin's row, so two at once cannot both see room under the cap.
    // "no key update" leaves the foreign keys to that row (new sessions) unblocked.
    const [creator] = await tx.select({ id: accUser.id }).from(accUser).where(eq(accUser.id, scope.userId)).for("no key update");
    if (!creator) throw new NotFoundError();
    const [active] = await tx.select({ total: count() }).from(accMcpTokens).where(and(notRevoked, notExpired));
    if ((active?.total ?? 0) >= MCP_TOKEN_LIMITS.active) throw new ConflictError("too_many_tokens");
    const [created] = await tx
      .insert(accMcpTokens)
      .values({
        name,
        tokenHash: hashOf(token),
        prefix: token.slice(0, STORED_PREFIX_LENGTH),
        personalData,
        createdBy: scope.userId,
        expiresAt: expiresInDays === undefined ? null : sql`now() + make_interval(days => ${expiresInDays}::int)`,
      })
      .returning({ id: accMcpTokens.id });
    if (!created) throw new Error("insert returned no row");
    await record(actorOf(scope), tokenSubject(created.id), { action: "access.mcp_token_create", fields: ["name", "personalData", "expiresAt"] }, tx);
    return created.id;
  });
  return { id, token };
}

/** Revokes a token for good. Revoking a revoked token changes nothing. */
export async function revokeMcpToken(scope: Scope, id: string): Promise<void> {
  assertAdmin(scope);
  if (!isUuid(id)) throw new NotFoundError();
  await getDb().transaction(async (tx) => {
    const [token] = await tx.select({ revokedAt: accMcpTokens.revokedAt }).from(accMcpTokens).where(eq(accMcpTokens.id, id)).for("update");
    if (!token) throw new NotFoundError();
    if (token.revokedAt) return;
    await tx.update(accMcpTokens).set({ revokedAt: sql`now()` }).where(eq(accMcpTokens.id, id));
    await record(actorOf(scope), tokenSubject(id), { action: "access.mcp_token_revoke", fields: ["revokedAt"] }, tx);
  });
}

/**
 * Every token, newest first, revoked and expired ones included; never the hash.
 * No cursor: only the admin creates them, by hand, so there are a handful.
 */
export async function listMcpTokens(scope: Scope): Promise<McpToken[]> {
  assertAdmin(scope);
  return getDb()
    .select({
      id: accMcpTokens.id,
      name: accMcpTokens.name,
      prefix: accMcpTokens.prefix,
      personalData: accMcpTokens.personalData,
      status: sql<McpToken["status"]>`case when ${accMcpTokens.revokedAt} is not null then 'revoked'
        when ${accMcpTokens.expiresAt} <= now() then 'expired' else 'active' end`,
      createdAt: accMcpTokens.createdAt,
      lastUsedAt: accMcpTokens.lastUsedAt,
      expiresAt: accMcpTokens.expiresAt,
      revokedAt: accMcpTokens.revokedAt,
    })
    .from(accMcpTokens)
    .orderBy(desc(accMcpTokens.createdAt), desc(accMcpTokens.id));
}

/**
 * The access a token grants, or null; it never says why. It takes no Scope: the
 * token is the credential. The scope it returns is that of the admin who
 * created the token, so the token stops working if that user is disabled or is
 * not the admin; a password change or reset-admin does not touch it.
 */
export async function validMcpToken(token: string): Promise<McpAccess | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const db = getDb();
  const [found] = await db
    .select({ id: accMcpTokens.id, createdBy: accMcpTokens.createdBy, personalData: accMcpTokens.personalData })
    .from(accMcpTokens)
    .innerJoin(accUser, eq(accUser.id, accMcpTokens.createdBy))
    .where(and(eq(accMcpTokens.tokenHash, hashOf(token)), notRevoked, notExpired, eq(accUser.role, "admin"), isNull(accUser.disabledAt)));
  if (!found) return null;
  // One conditional write, so a busy client does not update the row on every request.
  await db
    .update(accMcpTokens)
    .set({ lastUsedAt: sql`now()` })
    .where(
      and(
        eq(accMcpTokens.id, found.id),
        sql`(${accMcpTokens.lastUsedAt} is null or ${accMcpTokens.lastUsedAt} < now() - interval '1 minute')`,
      ),
    );
  return { scope: { kind: "admin", userId: found.createdBy }, tokenId: found.id, personalData: found.personalData };
}
