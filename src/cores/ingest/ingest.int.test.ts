import { createHash, randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { archiveClient, createClient, restoreClient } from "@/cores/clients";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, type Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import { beginIngest, createIngestKey, ingestDocument, ingestKeyStatus, IngestUnauthorizedError, regenerateIngestKey, revokeIngestKey } from ".";
import { endpointOf, noteUse } from "./keys";
import { resetIngestLimits } from "./session";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const tag = () => randomUUID().slice(0, 8);
const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await getDb().execute<T>(query))];
const docs = (botId: string) => rows(sql`select 1 from kno_documents where bot_id = ${botId}`);

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
beforeEach(() => resetIngestLimits());
afterEach(() => vi.restoreAllMocks());
afterAll(() => closeDb());

async function newClient() {
  const clientId = (await createClient(admin, { name: `Ingest ${tag()}` })).id;
  const { key } = await createIngestKey(admin, clientId);
  return { clientId, key };
}

const statusOf = (clientId: string) => ingestKeyStatus(admin, clientId);

describe("the ingest key", () => {
  it("is returned once, and only its SHA-256 and first characters are stored", async () => {
    const { clientId, key } = await newClient();
    expect(key).toMatch(/^bcing_[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(key.slice("bcing_".length), "base64url")).toHaveLength(32);
    const [row] = await rows(sql`select * from ing_endpoints where client_id = ${clientId}`);
    expect(row).toMatchObject({
      key_hash: createHash("sha256").update(key).digest("hex"),
      prefix: key.slice(0, 12),
      revoked_at: null,
      last_used_at: null,
    });
    expect(await statusOf(clientId)).toEqual({
      status: "active",
      prefix: key.slice(0, 12),
      createdAt: expect.any(Date),
      lastUsedAt: null,
      revokedAt: null,
    });
    expect(JSON.stringify(await statusOf(clientId))).not.toContain(key);
  });

  it("refuses a second active key and a client that does not exist, and needs an admin", async () => {
    const { clientId } = await newClient();
    await expect(createIngestKey(admin, clientId)).rejects.toThrow(new ConflictError("key_exists"));
    await expect(createIngestKey(admin, randomUUID())).rejects.toThrow(NotFoundError);
    await expect(createIngestKey(admin, "not-a-uuid")).rejects.toThrow(NotFoundError);
    const user: Scope = { kind: "client", clientId, userId: randomUUID() };
    await expect(createIngestKey(user, clientId)).rejects.toThrow(ForbiddenError);
    await expect(regenerateIngestKey(user, clientId)).rejects.toThrow(ForbiddenError);
    await expect(revokeIngestKey(user, clientId)).rejects.toThrow(ForbiddenError);
    await expect(ingestKeyStatus(user, clientId)).rejects.toThrow(ForbiddenError);
    expect(await rows(sql`select 1 from ing_endpoints where client_id = ${clientId}`)).toHaveLength(1);
  });

  it("stops working at once when regenerated or revoked, and a new one can be created after revoking", async () => {
    const { clientId, key } = await newClient();
    expect((await beginIngest({ key })).kind).toBe("ok");

    const { key: second } = await regenerateIngestKey(admin, clientId);
    expect(second).not.toBe(key);
    expect(await beginIngest({ key })).toEqual({ kind: "unauthorized" });
    expect((await beginIngest({ key: second })).kind).toBe("ok");

    await revokeIngestKey(admin, clientId);
    expect(await beginIngest({ key: second })).toEqual({ kind: "unauthorized" });
    expect(await statusOf(clientId)).toMatchObject({ status: "revoked", revokedAt: expect.any(Date) });
    await expect(regenerateIngestKey(admin, clientId)).rejects.toThrow(NotFoundError);
    // Revoking again changes nothing and records nothing.
    await revokeIngestKey(admin, clientId);
    expect(await rows(sql`select 1 from plt_audit_log where client_id = ${clientId} and action = 'ingest.key_revoke'`)).toHaveLength(1);

    const { key: third } = await createIngestKey(admin, clientId);
    expect((await beginIngest({ key: third })).kind).toBe("ok");
    expect(await statusOf(clientId)).toMatchObject({ status: "active", revokedAt: null });
  });

  it("answers no key at all as not found, and has no status", async () => {
    const clientId = (await createClient(admin, { name: `Ingest ${tag()}` })).id;
    expect(await statusOf(clientId)).toBeNull();
    await expect(regenerateIngestKey(admin, clientId)).rejects.toThrow(NotFoundError);
    await expect(revokeIngestKey(admin, clientId)).rejects.toThrow(NotFoundError);
  });

  it("records key actions in the audit log with field names only", async () => {
    const { clientId, key } = await newClient();
    await regenerateIngestKey(admin, clientId);
    await revokeIngestKey(admin, clientId);
    const entries = await rows<{ action: string; fields: string[]; subject_type: string }>(
      sql`select action, fields, subject_type from plt_audit_log where client_id = ${clientId} and subject_type = 'ingest_key' order by id`,
    );
    expect(entries).toEqual([
      { action: "ingest.key_create", fields: ["key"], subject_type: "ingest_key" },
      { action: "ingest.key_regenerate", fields: ["key"], subject_type: "ingest_key" },
      { action: "ingest.key_revoke", fields: ["revokedAt"], subject_type: "ingest_key" },
    ]);
    expect(JSON.stringify(entries)).not.toContain(key);
  });

  it("removes the key when the client is deleted", async () => {
    const { clientId } = await newClient();
    await getDb().execute(sql`delete from cli_clients where id = ${clientId}`);
    expect(await rows(sql`select 1 from ing_endpoints where client_id = ${clientId}`)).toHaveLength(0);
  });
});

describe("beginIngest", () => {
  it("answers the same unauthorized for missing, malformed, unknown, revoked and archived-client keys", async () => {
    const { clientId, key } = await newClient();
    for (const candidate of ["", "nope", `bcing_${"A".repeat(43)}`]) {
      expect(await beginIngest({ key: candidate })).toEqual({ kind: "unauthorized" });
    }
    await revokeIngestKey(admin, clientId);
    expect(await beginIngest({ key })).toEqual({ kind: "unauthorized" });

    const archived = await newClient();
    await archiveClient(admin, archived.clientId);
    expect(await beginIngest({ key: archived.key })).toEqual({ kind: "unauthorized" });
    await restoreClient(admin, archived.clientId);
    expect((await beginIngest({ key: archived.key })).kind).toBe("ok");
  });

  it("limits 120 requests a minute by key and records one warn event per refused window", async () => {
    const { clientId, key } = await newClient();
    for (let i = 0; i < 120; i++) expect((await beginIngest({ key })).kind).toBe("ok");
    const refused = await beginIngest({ key });
    if (refused.kind !== "limited") throw new Error("expected limited");
    expect(refused.retryAfterSeconds).toBeGreaterThan(0);
    expect((await beginIngest({ key })).kind).toBe("limited");
    const events = (await listEvents({ code: "ingest.rate_limited", clientId, limit: 10 })).items;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ level: "warn", clientId, subjectType: "ingest_key", data: {} });
    // Another client's key has its own window.
    expect((await beginIngest({ key: (await newClient()).key })).kind).toBe("ok");
  });

  it("rechecks the session just before writing: revoked, regenerated or archived gives unauthorized and stores nothing", async () => {
    const setup = async () => {
      const { clientId, key } = await newClient();
      const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
      const started = await beginIngest({ key });
      if (started.kind !== "ok") throw new Error("expected an active session");
      return { clientId, botId, session: started.session };
    };
    const revoked = await setup();
    await revokeIngestKey(admin, revoked.clientId);
    await expect(ingestDocument(revoked.session, { botId: revoked.botId, name: "FAQ", text: "Should not be stored." })).rejects.toThrow(
      IngestUnauthorizedError,
    );
    expect(await docs(revoked.botId)).toHaveLength(0);

    const rotated = await setup();
    await regenerateIngestKey(admin, rotated.clientId);
    await expect(ingestDocument(rotated.session, { botId: rotated.botId, name: "FAQ", text: "Should not be stored." })).rejects.toThrow(
      IngestUnauthorizedError,
    );
    expect(await docs(rotated.botId)).toHaveLength(0);

    const archived = await setup();
    await archiveClient(admin, archived.clientId);
    await expect(ingestDocument(archived.session, { botId: archived.botId, name: "FAQ", text: "Should not be stored." })).rejects.toThrow(
      IngestUnauthorizedError,
    );
    expect(await docs(archived.botId)).toHaveLength(0);
  });

  it("notes use only for the authenticated hash and an active row", async () => {
    const { clientId, key } = await newClient();
    const first = await endpointOf(key);
    if (!first) throw new Error("missing endpoint");
    await noteUse(first.id, first.keyHash);
    expect((await statusOf(clientId))?.lastUsedAt).toBeInstanceOf(Date);

    const { key: second } = await regenerateIngestKey(admin, clientId);
    expect((await statusOf(clientId))?.lastUsedAt).toBeNull();
    await noteUse(first.id, first.keyHash);
    expect((await statusOf(clientId))?.lastUsedAt).toBeNull();
    const next = await endpointOf(second);
    if (!next) throw new Error("missing endpoint");
    await noteUse(next.id, next.keyHash);
    expect((await statusOf(clientId))?.lastUsedAt).toBeInstanceOf(Date);

    await getDb().execute(sql`update ing_endpoints set last_used_at = null where client_id = ${clientId}`);
    await revokeIngestKey(admin, clientId);
    await noteUse(next.id, next.keyHash);
    expect((await statusOf(clientId))?.lastUsedAt).toBeNull();
  });

  it("notes the last use at most once a minute", async () => {
    const { clientId, key } = await newClient();
    await beginIngest({ key });
    const first = (await statusOf(clientId))?.lastUsedAt;
    expect(first).toBeInstanceOf(Date);
    await getDb().execute(sql`update ing_endpoints set last_used_at = now() - interval '50 seconds' where client_id = ${clientId}`);
    const recent = (await statusOf(clientId))?.lastUsedAt;
    await beginIngest({ key });
    expect((await statusOf(clientId))?.lastUsedAt).toEqual(recent);
    await getDb().execute(sql`update ing_endpoints set last_used_at = now() - interval '61 seconds' where client_id = ${clientId}`);
    await beginIngest({ key });
    expect((await statusOf(clientId))?.lastUsedAt?.getTime()).toBeGreaterThan(recent!.getTime());
  });
});
