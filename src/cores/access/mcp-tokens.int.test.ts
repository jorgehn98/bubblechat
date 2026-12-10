import { createHash, randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { createClient } from "@/cores/clients";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import { bootstrapAdmin, createClientUser, createMcpToken, listMcpTokens, resetAdmin, revokeMcpToken, validMcpToken } from ".";

let admin: Scope;

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await getDb().execute<T>(query))];
const removeAdmin = () => getDb().execute(sql`delete from acc_user where role = 'admin'`);

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
  await bootstrapAdmin("admin@example.test", "admin-password-for-tests");
  const [row] = await rows<{ id: string }>(sql`select id from acc_user where role = 'admin'`);
  admin = { kind: "admin", userId: (row as { id: string }).id };
});
beforeEach(() => getDb().execute(sql`delete from acc_mcp_tokens`));
// reset-admin changes the admin's password, and the other files of the run expect the one from the environment.
afterAll(async () => {
  await removeAdmin();
  await closeDb();
});

const create = (input: Partial<Parameters<typeof createMcpToken>[1]> = {}) =>
  createMcpToken(admin, { name: "Claude Code", personalData: false, ...input });

const lastUsed = async (id: string) =>
  (await rows<{ at: string | null }>(sql`select last_used_at::text as at from acc_mcp_tokens where id = ${id}`))[0]?.at;

const activeCount = async () =>
  (await listMcpTokens(admin)).filter((token) => token.status === "active").length;

describe("createMcpToken", () => {
  it("returns the token once and stores only its SHA-256 and first characters", async () => {
    const { id, token } = await create({ name: "  Laptop  " });
    expect(token).toMatch(/^bcmcp_[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token.slice("bcmcp_".length), "base64url")).toHaveLength(32);
    const [row] = await rows<Record<string, unknown>>(sql`select * from acc_mcp_tokens where id = ${id}`);
    expect(row).toMatchObject({
      name: "Laptop",
      token_hash: createHash("sha256").update(token).digest("hex"),
      prefix: token.slice(0, 12),
      personal_data: false,
      created_by: admin.userId,
      expires_at: null,
      last_used_at: null,
      revoked_at: null,
    });
    expect((await create()).token).not.toBe(token);
  });

  it("leaves the plain token and its hash out of every read, audit entry and event", async () => {
    const { id, token } = await create();
    await validMcpToken(token);
    const listed = JSON.stringify(await listMcpTokens(admin));
    await revokeMcpToken(admin, id);

    const hash = createHash("sha256").update(token).digest("hex");
    const random = token.slice("bcmcp_".length);
    const audit = await rows(sql`select * from plt_audit_log where subject_id = ${id} order by id`);
    expect(audit).toMatchObject([
      { actor_type: "admin", actor_id: admin.userId, subject_type: "mcp_token", action: "access.mcp_token_create", fields: ["name", "personalData", "expiresAt"] },
      { actor_type: "admin", actor_id: admin.userId, subject_type: "mcp_token", action: "access.mcp_token_revoke", fields: ["revokedAt"] },
    ]);
    const everything = JSON.stringify([
      await rows(sql`select * from plt_audit_log`),
      await rows(sql`select * from plt_events`),
      await rows(sql`select * from acc_mcp_tokens`),
    ]);
    expect(everything).not.toContain(random);
    expect(listed).not.toContain(random);
    expect(listed).not.toContain(hash);
    expect(JSON.stringify(audit)).not.toContain(hash);
  });

  it("rejects an empty or long name and an expiry outside 1 to 365 whole days, writing nothing", async () => {
    for (const [input, fields] of [
      [{ name: "   " }, { name: "required" }],
      [{ name: "n".repeat(61) }, { name: "too_long" }],
      [{ expiresInDays: 0 }, { expiresInDays: "invalid" }],
      [{ expiresInDays: 366 }, { expiresInDays: "invalid" }],
      [{ expiresInDays: 1.5 }, { expiresInDays: "invalid" }],
    ] as const) {
      const error = await create(input).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(InvalidInputError);
      expect((error as InvalidInputError).fields).toEqual(fields);
    }
    expect(await listMcpTokens(admin)).toEqual([]);
  });

  it("allows 10 active tokens, not counting revoked or expired ones", async () => {
    const first = await create();
    const second = await create({ expiresInDays: 30 });
    for (let i = 2; i < 10; i++) await create();
    await expect(create()).rejects.toThrow(new ConflictError("too_many_tokens"));

    await revokeMcpToken(admin, first.id);
    await create();
    await expect(create()).rejects.toThrow(new ConflictError("too_many_tokens"));

    await getDb().execute(sql`update acc_mcp_tokens set expires_at = now() - interval '1 second' where id = ${second.id}`);
    await create();
    expect(await activeCount()).toBe(10);
  });

  it("does not go over the cap when creations run at once", async () => {
    for (let i = 0; i < 9; i++) await create();
    // Open the connections first: otherwise the first creation commits while the others still connect, and nothing races.
    await Promise.all(Array.from({ length: 4 }, () => getDb().execute(sql`select pg_sleep(0.05)`)));
    const results = await Promise.allSettled([create(), create(), create(), create()]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []))).toEqual(
      Array.from({ length: 3 }, () => new ConflictError("too_many_tokens")),
    );
    expect(await activeCount()).toBe(10);
  });
});

describe("listMcpTokens", () => {
  it("lists every token newest first with its status", async () => {
    const revoked = await create({ name: "revoked" });
    const expired = await create({ name: "expired", expiresInDays: 90 });
    const active = await create({ name: "active", personalData: true, expiresInDays: 30 });
    await revokeMcpToken(admin, revoked.id);
    await getDb().execute(sql`update acc_mcp_tokens set expires_at = now() - interval '1 second' where id = ${expired.id}`);

    const list = await listMcpTokens(admin);
    expect(list.map((token) => [token.name, token.status])).toEqual([
      ["active", "active"],
      ["expired", "expired"],
      ["revoked", "revoked"],
    ]);
    expect(list[0]).toEqual({
      id: active.id,
      name: "active",
      prefix: active.token.slice(0, 12),
      personalData: true,
      status: "active",
      createdAt: expect.any(Date),
      lastUsedAt: null,
      expiresAt: expect.any(Date),
      revokedAt: null,
    });
    const { createdAt, expiresAt } = list[0] as { createdAt: Date; expiresAt: Date };
    const days = (expiresAt.getTime() - createdAt.getTime()) / 86_400_000;
    expect(days).toBeCloseTo(30, 1);
    expect(list[2]?.revokedAt).toBeInstanceOf(Date);
  });
});

describe("revokeMcpToken", () => {
  it("revokes once: a second call keeps the first date and records nothing", async () => {
    const { id, token } = await create();
    await revokeMcpToken(admin, id);
    const [first] = await listMcpTokens(admin);
    await revokeMcpToken(admin, id);
    expect(await listMcpTokens(admin)).toEqual([first]);
    expect(await validMcpToken(token)).toBeNull();
    expect(await rows(sql`select 1 from plt_audit_log where subject_id = ${id} and action = 'access.mcp_token_revoke'`)).toHaveLength(1);
  });

  it("answers an unknown or malformed id as not found", async () => {
    await expect(revokeMcpToken(admin, randomUUID())).rejects.toThrow(NotFoundError);
    await expect(revokeMcpToken(admin, "not-a-uuid")).rejects.toThrow(NotFoundError);
  });
});

describe("validMcpToken", () => {
  it("gives the admin scope of the token's creator and its personal data flag", async () => {
    const without = await create();
    const withData = await create({ personalData: true, expiresInDays: 1 });
    expect(await validMcpToken(without.token)).toEqual({ scope: admin, tokenId: without.id, personalData: false });
    expect(await validMcpToken(withData.token)).toEqual({ scope: admin, tokenId: withData.id, personalData: true });
  });

  it("answers null for an expired, unknown or malformed token", async () => {
    const { id, token } = await create({ expiresInDays: 1 });
    await getDb().execute(sql`update acc_mcp_tokens set expires_at = now() - interval '1 second' where id = ${id}`);
    for (const candidate of [token, `bcmcp_${"a".repeat(43)}`, "", "bcmcp_", token.slice(0, -1), `${token}a`, `xxxxx_${token.slice(6)}`, "' or 1=1 --"]) {
      expect(await validMcpToken(candidate)).toBeNull();
    }
    expect(await lastUsed(id)).toBeNull();
  });

  it("answers null when the creator is disabled or is not the admin", async () => {
    const { id, token } = await create();
    await getDb().execute(sql`update acc_user set disabled_at = now() where id = ${admin.userId}`);
    expect(await validMcpToken(token)).toBeNull();
    await getDb().execute(sql`update acc_user set disabled_at = null where id = ${admin.userId}`);
    expect(await validMcpToken(token)).not.toBeNull();

    const { id: clientId } = await createClient(admin, { name: "Mcp client" });
    const { userId } = await createClientUser(admin, { clientId, email: `mcp-${randomUUID()}@example.test`, name: "Ana" });
    await getDb().execute(sql`update acc_mcp_tokens set created_by = ${userId} where id = ${id}`);
    expect(await validMcpToken(token)).toBeNull();
  });

  it("writes the last use at most once a minute", async () => {
    const { id, token } = await create();
    await validMcpToken(token);
    const first = await lastUsed(id);
    expect(first).not.toBeNull();

    await getDb().execute(sql`update acc_mcp_tokens set last_used_at = now() - interval '50 seconds' where id = ${id}`);
    const recent = await lastUsed(id);
    expect(await validMcpToken(token)).not.toBeNull();
    expect(await lastUsed(id)).toBe(recent);

    await getDb().execute(sql`update acc_mcp_tokens set last_used_at = now() - interval '61 seconds' where id = ${id}`);
    const old = await lastUsed(id);
    await validMcpToken(token);
    expect(await lastUsed(id)).not.toBe(old);
  });

  it("keeps working after reset-admin: tokens are revoked explicitly", async () => {
    const { id, token } = await create();
    await resetAdmin();
    expect(await validMcpToken(token)).toEqual({ scope: admin, tokenId: id, personalData: false });
  });
});

describe("a client scope", () => {
  it("cannot create, revoke or list tokens", async () => {
    const { id, token } = await create();
    const client: Scope = { kind: "client", userId: randomUUID(), clientId: randomUUID() };
    await expect(createMcpToken(client, { name: "x", personalData: true })).rejects.toThrow(ForbiddenError);
    await expect(revokeMcpToken(client, id)).rejects.toThrow(ForbiddenError);
    await expect(listMcpTokens(client)).rejects.toThrow(ForbiddenError);
    expect(await validMcpToken(token)).not.toBeNull();
    expect(await activeCount()).toBe(1);
  });
});
