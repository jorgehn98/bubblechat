import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { auditFor } from "@/platform/audit";
import { decrypt, encrypt } from "@/platform/crypto";
import { createDb } from "@/platform/db/client";
import { closeDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";
import { ConflictError, ForbiddenError, InvalidInputError, type Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import {
  checkBudget,
  clientAccount,
  MissingApiKeyError,
  provisionAccount,
  provisionAccountJob,
  provisionClientAccount,
  setClientKeyEnabled,
  setManualKey,
  settleCallJob,
} from "./index";
import { resetBudgetCache } from "./internal/budget-cache";
import { startChat } from "./internal/chat";
import { startEmbed } from "./internal/embed";
import { resolveCallWith } from "./internal/resolve";
import { startFakeManagement, type FakeManagement } from "./internal/test-kit";
import { keyAad, transportFor } from "./internal/transport";
import { mdlCalls, mdlClientAccounts } from "./schema";

// The environment is read once, on first use: set it before anything asks for it.
const MANAGEMENT_KEY = "sk-or-v1-management-secret-0123456789abcdef";
const INSTANCE_KEY = "sk-or-v1-instance-secret-0123456789abcdef";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };
let fake: FakeManagement;

const first = { retryCount: 0, retryLimit: 5 };
const last = { retryCount: 5, retryLimit: 5 };

beforeAll(async () => {
  fake = await startFakeManagement();
  Object.assign(process.env, { OPENROUTER_MANAGEMENT_KEY: MANAGEMENT_KEY, OPENROUTER_API_KEY: INSTANCE_KEY, OPENROUTER_BASE_URL: fake.baseURL });
  await runMigrations(url);
  registerJob(provisionAccountJob.name, async () => {}, provisionAccountJob.options);
  registerJob(settleCallJob.name, async () => {}, settleCallJob.options);
  await startSender({ url });
});

afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  await fake.close();
  await closeDb();
  await db.$client.end({ timeout: 5 });
});

beforeEach(() => {
  fake.reset();
  resetBudgetCache();
});

let counter = 0;
const newClient = () => {
  counter += 1;
  return { clientId: `cli_acc_${counter}`, clientName: `Acme Bikes ${counter}` };
};

const accountOf = async (clientId: string) => (await db.select().from(mdlClientAccounts).where(eq(mdlClientAccounts.clientId, clientId)))[0];

const accountEvents = async (clientId: string) =>
  (await listEvents({ clientId, limit: 50 }, db)).items.map(({ level, code, subjectType, subjectId, data }) => ({ level, code, subjectType, subjectId, data }));

const queuedJobs = async (clientId: string) =>
  [...(await db.execute<{ state: string }>(sql`select state from pgboss.job where name = ${provisionAccountJob.name} and singleton_key = ${clientId}`))];

/** A client with a ready managed account, made through the real job. */
async function readyClient() {
  const client = newClient();
  await provisionClientAccount(admin, client);
  await provisionAccount({ clientId: client.clientId }, first);
  const row = await accountOf(client.clientId);
  expect(row?.status).toBe("ready");
  const made = [...fake.keys.values()].find((key) => key.hash === row?.keyHash);
  return { ...client, key: made?.key as string, hash: row?.keyHash as string };
}

describe("provisionClientAccount", () => {
  it("leaves the account pending with its workspace slug and queues the job once", async () => {
    const client = newClient();
    expect(await provisionClientAccount(admin, client)).toEqual({ queued: true });
    expect(await accountOf(client.clientId)).toMatchObject({
      source: "managed",
      status: "pending",
      workspaceSlug: `bc-acme-bikes-${counter}`,
      workspaceId: null,
      keyEnc: null,
      keyHash: null,
      lastErrorCode: null,
    });
    expect(await queuedJobs(client.clientId)).toHaveLength(1);

    // A retry while the job is still queued merges into it.
    expect(await provisionClientAccount(admin, client)).toEqual({ queued: true });
    expect(await queuedJobs(client.clientId)).toHaveLength(1);
    expect(fake.requests).toEqual([]);
  });

  it("gives another client with the same name the next free slug", async () => {
    const [one, two, three] = [newClient(), newClient(), newClient()];
    for (const client of [one, two, three]) await provisionClientAccount(admin, { clientId: client.clientId, clientName: "Ñandú  & Co." });
    expect([one, two, three].map(async (client) => (await accountOf(client.clientId))?.workspaceSlug)).toHaveLength(3);
    const slugs = await Promise.all([one, two, three].map(async (client) => (await accountOf(client.clientId))?.workspaceSlug));
    expect(slugs).toEqual(["bc-nandu-co", "bc-nandu-co-2", "bc-nandu-co-3"]);
  });

  it("keeps the slug of a client when it is retried, and stores a workspace id given by hand (plan B)", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    await db.update(mdlClientAccounts).set({ status: "failed", lastErrorCode: "workspace_forbidden" }).where(eq(mdlClientAccounts.clientId, client.clientId));
    await provisionClientAccount(admin, { ...client, clientName: "Another name", workspaceId: " ws_by_hand-1 " });
    expect(await accountOf(client.clientId)).toMatchObject({
      status: "pending",
      lastErrorCode: null,
      workspaceSlug: `bc-acme-bikes-${counter}`,
      workspaceId: "ws_by_hand-1",
    });
  });

  it("refuses an account that already has a key and leaves it untouched", async () => {
    const client = await readyClient();
    const before = await accountOf(client.clientId);
    await expect(provisionClientAccount(admin, { clientId: client.clientId, clientName: client.clientName })).rejects.toBeInstanceOf(ConflictError);
    expect(await accountOf(client.clientId)).toEqual(before);
  });

  it("is for the admin only and checks its input", async () => {
    const client = newClient();
    const clientScope: Scope = { kind: "client", userId: randomUUID(), clientId: client.clientId };
    await expect(provisionClientAccount(clientScope, client)).rejects.toBeInstanceOf(ForbiddenError);
    for (const bad of [{ ...client, clientName: "  " }, { ...client, clientName: "x".repeat(201) }, { ...client, workspaceId: "ws id/../" }, { ...client, clientId: "has space" }]) {
      await expect(provisionClientAccount(admin, bad)).rejects.toBeInstanceOf(InvalidInputError);
    }
    expect(await accountOf(client.clientId)).toBeUndefined();
  });

  it("audits field names only", async () => {
    const client = newClient();
    await provisionClientAccount(admin, { ...client, workspaceId: "ws_audit" });
    const history = await auditFor({ type: "client_account", id: client.clientId }, { limit: 5 }, db);
    expect(history.items.map((entry) => entry.change)).toEqual([{ action: "models.provision_account", fields: ["clientId", "workspaceId"] }]);
    expect(JSON.stringify(history.items)).not.toContain("ws_audit");
  });
});

describe("the models.provision-account job", () => {
  it("creates the workspace and a key without credit limit, stores the key encrypted and says so", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    await provisionAccount({ clientId: client.clientId }, first);

    const slug = `bc-acme-bikes-${counter}`;
    expect(fake.to("GET /workspaces/:id").map((request) => request.path)).toEqual([`/workspaces/${slug}`]);
    expect(fake.to("POST /workspaces")[0]?.body).toEqual({ name: slug, slug });
    const workspace = fake.workspaces.get(slug);
    expect(fake.to("POST /keys")[0]?.body).toEqual({ name: `bubblechat ${client.clientId}`, workspace_id: workspace?.id, limit: null });
    expect(fake.requests.every((request) => request.authorization === `Bearer ${MANAGEMENT_KEY}`)).toBe(true);

    const row = await accountOf(client.clientId);
    const made = [...fake.keys.values()][0];
    expect(row).toMatchObject({ status: "ready", lastErrorCode: null, workspaceId: workspace?.id, keyHash: made?.hash, keyLabel: "sk-or-v1-abc...xyz" });
    expect(row?.keyEnc).not.toContain(made?.key);
    expect(decrypt(row?.keyEnc as string, keyAad(client.clientId))).toBe(made?.key);
    expect(await accountEvents(client.clientId)).toEqual([
      { level: "info", code: "models.account_provisioned", subjectType: "client_account", subjectId: client.clientId, data: { workspaceId: workspace?.id } },
    ]);
  });

  it("adopts a workspace that already has the slug instead of creating one", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    fake.workspaces.set(`bc-acme-bikes-${counter}`, { id: "ws_existing", slug: `bc-acme-bikes-${counter}` });
    await provisionAccount({ clientId: client.clientId }, first);
    expect(fake.to("POST /workspaces")).toEqual([]);
    expect(await accountOf(client.clientId)).toMatchObject({ status: "ready", workspaceId: "ws_existing" });
    expect([...fake.keys.values()][0]?.workspaceId).toBe("ws_existing");
  });

  it("uses the workspace id given by hand without looking for or creating a workspace", async () => {
    const client = newClient();
    await provisionClientAccount(admin, { ...client, workspaceId: "ws_by_hand" });
    await provisionAccount({ clientId: client.clientId }, first);
    expect(fake.to("GET /workspaces/:id")).toEqual([]);
    expect(fake.to("POST /workspaces")).toEqual([]);
    expect(fake.to("POST /keys")[0]?.body).toMatchObject({ workspace_id: "ws_by_hand" });
    expect((await accountOf(client.clientId))?.status).toBe("ready");
  });

  it("does nothing twice: a second run of a finished account makes no request and no second key", async () => {
    const client = await readyClient();
    const requests = fake.requests.length;
    await provisionAccount({ clientId: client.clientId }, first);
    expect(fake.requests).toHaveLength(requests);
    expect(fake.keys.size).toBe(1);
    await provisionAccount({ clientId: "cli_acc_unknown" }, first);
    await provisionAccount({ clientId: 42 }, first);
    expect(fake.requests).toHaveLength(requests);
  });

  it("ends in failed with workspace_forbidden, without retrying, when the key may not create workspaces (plan B)", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    fake.answer("POST /workspaces", { status: 403, body: { error: { code: 403, message: "Forbidden" } } });
    await provisionAccount({ clientId: client.clientId }, first);

    expect(await accountOf(client.clientId)).toMatchObject({ status: "failed", lastErrorCode: "workspace_forbidden", keyEnc: null, workspaceId: null });
    expect(fake.to("POST /keys")).toEqual([]);
    expect(await accountEvents(client.clientId)).toEqual([
      { level: "error", code: "models.account_provision_failed", subjectType: "client_account", subjectId: client.clientId, data: { code: "workspace_forbidden" } },
    ]);
    // The retry from the panel, with the workspace made by hand, finishes it.
    await provisionClientAccount(admin, { ...client, workspaceId: "ws_by_hand" });
    await provisionAccount({ clientId: client.clientId }, first);
    expect(await accountOf(client.clientId)).toMatchObject({ status: "ready", lastErrorCode: null, workspaceId: "ws_by_hand" });
  });

  it("ends in failed with management_unauthorized, without retrying, on a 401", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    fake.answer("GET /workspaces/:id", { status: 401, body: { error: { code: 401, message: "No auth" } } });
    await provisionAccount({ clientId: client.clientId }, first);
    expect(await accountOf(client.clientId)).toMatchObject({ status: "failed", lastErrorCode: "management_unauthorized" });
  });

  it("retries a server error and finishes where it stopped: one workspace, one key", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    fake.answer("POST /keys", { status: 500, body: { error: { code: 500, message: "boom" } } }, 1);

    await expect(provisionAccount({ clientId: client.clientId }, first)).rejects.toMatchObject({ message: "http_500" });
    expect(await accountOf(client.clientId)).toMatchObject({ status: "pending", lastErrorCode: null });
    expect((await accountOf(client.clientId))?.workspaceId).not.toBeNull();
    expect(await accountEvents(client.clientId)).toEqual([]);

    await provisionAccount({ clientId: client.clientId }, { retryCount: 1, retryLimit: 5 });
    expect((await accountOf(client.clientId))?.status).toBe("ready");
    expect(fake.to("POST /workspaces")).toHaveLength(1);
    expect(fake.keys.size).toBe(1);
  });

  it.each([
    ["a 429", { status: 429, body: {} }, "http_429"],
    ["a server error", { status: 503, body: {} }, "http_503"],
    ["an answer that is not JSON", { status: 201, body: "<html>" }, "invalid_response"],
  ])("ends in failed with the code, and an event, when %s persists to the last attempt", async (_name, answer, code) => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    fake.answer("POST /keys", answer);
    await provisionAccount({ clientId: client.clientId }, last);
    expect(await accountOf(client.clientId)).toMatchObject({ status: "failed", lastErrorCode: code });
    expect((await accountEvents(client.clientId)).map((event) => event.code)).toEqual(["models.account_provision_failed"]);
  });

  it("deletes the key it just made, by its hash, and retries when the key cannot be stored", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    // A constraint only this test knows about makes the write of this label fail, as a real database error would.
    await db.execute(sql`alter table mdl_client_accounts add constraint zz_unstorable check (key_label is distinct from 'unstorable') not valid`);
    try {
      fake.answer("POST /keys", { status: 201, body: { data: { hash: "hash_unstorable", label: "unstorable" }, key: "sk-or-v1-unstorable-0123456789" } });
      fake.keys.set("hash_unstorable", { hash: "hash_unstorable", key: "sk-or-v1-unstorable-0123456789", workspaceId: "x", disabled: false });
      await expect(provisionAccount({ clientId: client.clientId }, first)).rejects.toBeInstanceOf(Error);
      expect(fake.to("DELETE /keys/:id").map((request) => request.path)).toEqual(["/keys/hash_unstorable"]);
      expect(fake.keys.has("hash_unstorable")).toBe(false);
      expect(await accountOf(client.clientId)).toMatchObject({ status: "pending", keyEnc: null, keyHash: null });
    } finally {
      await db.execute(sql`alter table mdl_client_accounts drop constraint zz_unstorable`);
    }
  });

  it("deletes the key when it cannot be encrypted either, and logs only a code if even that fails", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    const crypto = await import("@/platform/crypto");
    const failing = vi.spyOn(crypto, "encrypt").mockImplementation(() => {
      throw new Error("no key material");
    });
    fake.answer("DELETE /keys/:id", { status: 500, body: {} });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    let output = "";
    try {
      await expect(provisionAccount({ clientId: client.clientId }, first)).rejects.toBeInstanceOf(Error);
      output = JSON.stringify(logged.mock.calls);
    } finally {
      failing.mockRestore();
      logged.mockRestore();
    }
    const [made] = [...fake.keys.values()];
    expect(fake.to("DELETE /keys/:id").map((request) => request.path)).toEqual([`/keys/${made?.hash}`]);
    expect(output).toContain("could not be deleted: http_500");
    expect(output).not.toContain(made?.key);
  });

  it("deletes the key and leaves the account alone when something else took the account over meanwhile", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    fake.before("POST /keys", async () => {
      await db
        .update(mdlClientAccounts)
        .set({ source: "manual", status: "ready", keyEnc: encrypt("sk-or-v1-pasted-0123456789abcdef", keyAad(client.clientId)) })
        .where(eq(mdlClientAccounts.clientId, client.clientId));
    });
    await provisionAccount({ clientId: client.clientId }, first);
    expect(fake.keys.size).toBe(0);
    expect(await accountOf(client.clientId)).toMatchObject({ source: "manual", status: "ready", keyHash: null });
    expect(await accountEvents(client.clientId)).toEqual([]);
  });

  it("changes what checkBudget says as soon as the account is ready", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    expect(await checkBudget({ clientId: client.clientId, botId: "bot_acc_1" })).toEqual({ allowed: false, reason: "account" });
    await provisionAccount({ clientId: client.clientId }, first);
    expect(await checkBudget({ clientId: client.clientId, botId: "bot_acc_1" })).toEqual({ allowed: true });
  });
});

/** A key OpenRouter (the fake) knows, as one an admin would paste. */
const pasted = (workspaceId = "ws_manual") => {
  const key = `sk-or-v1-${randomUUID().replaceAll("-", "")}`;
  fake.keys.set(`hash_${key.slice(-6)}`, { hash: `hash_${key.slice(-6)}`, key, workspaceId, disabled: false });
  return key;
};

describe("setManualKey", () => {
  it("checks the key with GET /key using the key itself, and stores it encrypted as a manual account", async () => {
    const client = newClient();
    const key = pasted();
    await setManualKey(admin, { clientId: client.clientId, key: `  ${key}  ` });

    expect(fake.requests.map(({ method, path, authorization }) => ({ method, path, authorization }))).toEqual([{ method: "GET", path: "/key", authorization: `Bearer ${key}` }]);
    const row = await accountOf(client.clientId);
    expect(row).toMatchObject({ source: "manual", status: "ready", keyHash: null, keyLabel: "sk-or-v1-abc...xyz", workspaceId: "ws_manual", lastErrorCode: null });
    expect(decrypt(row?.keyEnc as string, keyAad(client.clientId))).toBe(key);
    expect(await clientAccount(admin, client.clientId)).toMatchObject({ source: "manual", status: "ready", keyLabel: "sk-or-v1-abc...xyz" });
    const history = await auditFor({ type: "client_account", id: client.clientId }, { limit: 5 }, db);
    expect(history.items.map((entry) => entry.change)).toEqual([{ action: "models.set_manual_key", fields: ["clientId", "key"] }]);
  });

  it("refuses a key OpenRouter does not know, without echoing it or writing anything", async () => {
    const client = newClient();
    const key = `sk-or-v1-${randomUUID().replaceAll("-", "")}`;
    const failure = await setManualKey(admin, { clientId: client.clientId, key }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(InvalidInputError);
    expect(failure).toMatchObject({ fields: { key: "invalid_key" } });
    expect(JSON.stringify([failure, (failure as Error).message, (failure as Error).stack])).not.toContain(key);
    expect(await accountOf(client.clientId)).toBeUndefined();
  });

  it.each([
    ["is_management_key", { data: { is_management_key: true } }],
    ["is_provisioning_key", { data: { is_provisioning_key: true, is_management_key: false } }],
  ])("refuses a management key (%s)", async (_name, body) => {
    const client = newClient();
    fake.answer("GET /key", { status: 200, body });
    await expect(setManualKey(admin, { clientId: client.clientId, key: "sk-or-v1-whatever-0123456789abcdef" })).rejects.toMatchObject({ fields: { key: "management_key_rejected" } });
    expect(await accountOf(client.clientId)).toBeUndefined();
  });

  it("says it could not check the key, not that the key is wrong, when OpenRouter fails", async () => {
    const client = newClient();
    fake.answer("GET /key", { status: 503, body: {} });
    await expect(setManualKey(admin, { clientId: client.clientId, key: "sk-or-v1-whatever-0123456789abcdef" })).rejects.toMatchObject({ fields: { key: "check_failed" } });
    expect(await accountOf(client.clientId)).toBeUndefined();
  });

  it("rejects a key of the wrong shape before any request", async () => {
    const client = newClient();
    for (const key of ["short", "x".repeat(301), `sk-or-v1-${"a".repeat(10)} ${"b".repeat(10)}`, `sk-or-v1-${"a".repeat(20)}\n`.replace(/\n$/, "\u0007"), "", "  "]) {
      await expect(setManualKey(admin, { clientId: client.clientId, key })).rejects.toBeInstanceOf(InvalidInputError);
    }
    expect(fake.requests).toEqual([]);
  });

  it("replaces a managed account and is for the admin only", async () => {
    const managed = await readyClient();
    const key = pasted();
    await setManualKey(admin, { clientId: managed.clientId, key });
    expect(await accountOf(managed.clientId)).toMatchObject({ source: "manual", status: "ready", keyHash: null });
    await expect(setManualKey({ kind: "client", userId: randomUUID(), clientId: managed.clientId }, { clientId: managed.clientId, key })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("setClientKeyEnabled", () => {
  it("disables the key in OpenRouter and the account here, then enables both again, and the budget follows at once", async () => {
    const client = await readyClient();
    const target = { clientId: client.clientId, botId: "bot_acc_toggle" };
    expect(await checkBudget(target)).toEqual({ allowed: true });
    fake.requests.length = 0;

    expect(await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: false })).toEqual({ ok: true });
    expect(fake.requests.map(({ method, path, body, authorization }) => ({ method, path, body, authorization }))).toEqual([
      { method: "PATCH", path: `/keys/${client.hash}`, body: { disabled: true }, authorization: `Bearer ${MANAGEMENT_KEY}` },
    ]);
    expect(await accountOf(client.clientId)).toMatchObject({ status: "disabled", lastErrorCode: null });
    expect(await checkBudget(target)).toEqual({ allowed: false, reason: "account" });

    expect(await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: true })).toEqual({ ok: true });
    expect(fake.requests.at(-1)?.body).toEqual({ disabled: false });
    expect(await accountOf(client.clientId)).toMatchObject({ status: "ready", lastErrorCode: null });
    expect(await checkBudget(target)).toEqual({ allowed: true });
    expect(fake.keys.get(client.hash)?.disabled).toBe(false);
  });

  it("disables the account here even when OpenRouter refuses, and leaves an event and a code", async () => {
    const client = await readyClient();
    fake.answer("PATCH /keys/:id", { status: 500, body: { error: { code: 500, message: "boom" } } });
    expect(await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: false })).toEqual({ ok: false });
    expect(await accountOf(client.clientId)).toMatchObject({ status: "disabled", lastErrorCode: "disable_failed" });
    expect((await accountEvents(client.clientId)).at(0)).toEqual({
      level: "warn",
      code: "models.account_key_toggle_failed",
      subjectType: "client_account",
      subjectId: client.clientId,
      data: { action: "disable", code: "http_500" },
    });
    expect((await clientAccount(admin, client.clientId)).lastErrorCode).toBe("disable_failed");
  });

  it("keeps the account disabled when OpenRouter refuses to enable the key", async () => {
    const client = await readyClient();
    await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: false });
    fake.answer("PATCH /keys/:id", { status: 429, body: {} });
    expect(await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: true })).toEqual({ ok: false });
    expect(await accountOf(client.clientId)).toMatchObject({ status: "disabled", lastErrorCode: "enable_failed" });
    expect((await accountEvents(client.clientId)).at(0)).toMatchObject({ code: "models.account_key_toggle_failed", data: { action: "enable", code: "http_429" } });
    fake.answer("PATCH /keys/:id", { status: 500 }, 0);
    expect(await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: true })).toEqual({ ok: true });
    expect(await accountOf(client.clientId)).toMatchObject({ status: "ready", lastErrorCode: null });
  });

  it("does nothing for a client without account, and only flips the status of a manual key", async () => {
    expect(await setClientKeyEnabled(admin, { clientId: "cli_acc_none", enabled: false })).toEqual({ ok: true });
    expect(fake.requests).toEqual([]);

    const client = newClient();
    const key = `sk-or-v1-${randomUUID().replaceAll("-", "")}`;
    fake.keys.set("hash_m", { hash: "hash_m", key, workspaceId: "ws", disabled: false });
    await setManualKey(admin, { clientId: client.clientId, key });
    fake.requests.length = 0;
    expect(await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: false })).toEqual({ ok: true });
    expect((await accountOf(client.clientId))?.status).toBe("disabled");
    expect(await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: true })).toEqual({ ok: true });
    expect((await accountOf(client.clientId))?.status).toBe("ready");
    expect(fake.requests).toEqual([]);
  });

  it("leaves a pending or failed account as it is", async () => {
    const client = newClient();
    await provisionClientAccount(admin, client);
    expect(await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: false })).toEqual({ ok: true });
    expect(await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: true })).toEqual({ ok: true });
    expect((await accountOf(client.clientId))?.status).toBe("pending");
    expect(fake.requests).toEqual([]);
  });

  it("is for the admin only", async () => {
    await expect(setClientKeyEnabled({ kind: "client", userId: randomUUID(), clientId: "cli_acc_x" }, { clientId: "cli_acc_x", enabled: false })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("clientAccount", () => {
  it("says the client uses the instance key when it has no account, and never returns a key", async () => {
    expect(await clientAccount(admin, "cli_acc_nothing")).toEqual({
      source: "instance",
      status: null,
      workspaceId: null,
      workspaceSlug: null,
      keyLabel: null,
      lastErrorCode: null,
      updatedAt: null,
      managementAvailable: true,
    });
    const client = await readyClient();
    const view = await clientAccount(admin, client.clientId);
    expect(Object.keys(view).toSorted()).toEqual(["keyLabel", "lastErrorCode", "managementAvailable", "source", "status", "updatedAt", "workspaceId", "workspaceSlug"]);
    expect(JSON.stringify(view)).not.toContain(client.key);
    expect(view).toMatchObject({ source: "managed", status: "ready", workspaceSlug: expect.stringMatching(/^bc-/) });
    await expect(clientAccount({ kind: "client", userId: randomUUID(), clientId: client.clientId }, client.clientId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

const chat = (clientId: string) => ({
  clientId,
  botId: `bot_${clientId}`,
  purpose: "chat" as const,
  model: { primary: "openai/gpt-x" },
  instructions: "Be brief.",
  messages: [{ role: "user" as const, content: "Hola" }],
});
const embedding = (clientId: string) => ({ clientId, botId: `bot_${clientId}`, model: "qwen/qwen3-embedding-8b", dimensions: 4, values: ["uno"] });
const callRow = async (turnId: string) => (await db.select().from(mdlCalls).where(eq(mdlCalls.turnId, turnId)))[0];
const authorizations = (route: string) => fake.to(route).map((request) => request.authorization);

async function run(clientId: string) {
  const call = await startChat(chat(clientId), { db });
  for await (const part of call.textStream) void part;
  return call.done;
}

describe("which key each call uses", () => {
  it("uses the client's own key and records key mode client when the account is ready", async () => {
    const client = await readyClient();
    const { turnId } = await run(client.clientId);
    expect(authorizations("POST /chat/completions")).toEqual([`Bearer ${client.key}`]);
    expect(await callRow(turnId)).toMatchObject({ keyMode: "client", clientId: client.clientId });

    const embedded = await startEmbed(embedding(client.clientId), { db });
    expect(authorizations("POST /embeddings")).toEqual([`Bearer ${client.key}`]);
    expect(await callRow(embedded.turnId)).toMatchObject({ keyMode: "client", purpose: "embedding" });
  });

  it("uses the instance key and records key mode instance when the client has no account", async () => {
    const { turnId } = await run("cli_acc_without");
    expect(authorizations("POST /chat/completions")).toEqual([`Bearer ${INSTANCE_KEY}`]);
    expect(await callRow(turnId)).toMatchObject({ keyMode: "instance" });
    await startEmbed(embedding("cli_acc_without"), { db });
    expect(authorizations("POST /embeddings")).toEqual([`Bearer ${INSTANCE_KEY}`]);
  });

  it.each(["pending", "failed", "disabled"] as const)("fails with MissingApiKeyError, writing and calling nothing, when the account is %s", async (status) => {
    const client = newClient();
    await db.insert(mdlClientAccounts).values({ clientId: client.clientId, source: "managed", status, keyEnc: status === "disabled" ? encrypt("sk-or-v1-old-0123456789abcdef", keyAad(client.clientId)) : null });
    await expect(startChat(chat(client.clientId), { db })).rejects.toBeInstanceOf(MissingApiKeyError);
    await expect(startEmbed(embedding(client.clientId), { db })).rejects.toBeInstanceOf(MissingApiKeyError);
    expect(fake.requests).toEqual([]);
    expect(await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, client.clientId))).toEqual([]);
  });

  it("never lets one client use another's key", async () => {
    const [one, two] = [await readyClient(), await readyClient()];
    await run(one.clientId);
    await run(two.clientId);
    expect(authorizations("POST /chat/completions")).toEqual([`Bearer ${one.key}`, `Bearer ${two.key}`]);

    // A ciphertext copied to another client's row does not decrypt there: the AAD names its owner.
    const stolen = (await accountOf(one.clientId))?.keyEnc as string;
    await db.update(mdlClientAccounts).set({ keyEnc: stolen }).where(eq(mdlClientAccounts.clientId, two.clientId));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(transportFor(two.clientId, db)).rejects.toBeInstanceOf(MissingApiKeyError);
    } finally {
      logged.mockRestore();
    }
  });

  it("decrypts the key on every call, so a replaced key is used at once", async () => {
    const client = await readyClient();
    await run(client.clientId);
    const replacement = "sk-or-v1-replacement-0123456789abcdef";
    await db.update(mdlClientAccounts).set({ keyEnc: encrypt(replacement, keyAad(client.clientId)) }).where(eq(mdlClientAccounts.clientId, client.clientId));
    await run(client.clientId);
    expect(authorizations("POST /chat/completions")).toEqual([`Bearer ${client.key}`, `Bearer ${replacement}`]);
  });

  it("closes the cost with the key the call was made with, whatever the account says now", async () => {
    fake.chatCost = null;
    const client = await readyClient();
    const { turnId } = await run(client.clientId);
    const [step] = await db.select().from(mdlCalls).where(eq(mdlCalls.turnId, turnId));
    expect(step).toMatchObject({ costState: "pending", keyMode: "client" });

    await setClientKeyEnabled(admin, { clientId: client.clientId, enabled: false });
    await resolveCallWith({ turnId, step: 0, generationId: step?.generationId as string }, { db });
    expect(authorizations("GET /generation")).toEqual([`Bearer ${client.key}`]);
    expect(await callRow(turnId)).toMatchObject({ costState: "known", costUsd: "0.004200000000" });

    const own = await run("cli_acc_instance_settle");
    const [instanceStep] = await db.select().from(mdlCalls).where(eq(mdlCalls.turnId, own.turnId));
    await resolveCallWith({ turnId: own.turnId, step: 0, generationId: instanceStep?.generationId as string }, { db });
    expect(authorizations("GET /generation")).toEqual([`Bearer ${client.key}`, `Bearer ${INSTANCE_KEY}`]);
  });

  it("cannot close a client-key call when the client's key is gone", async () => {
    fake.chatCost = null;
    const client = await readyClient();
    const { turnId } = await run(client.clientId);
    const [step] = await db.select().from(mdlCalls).where(eq(mdlCalls.turnId, turnId));
    await db.delete(mdlClientAccounts).where(eq(mdlClientAccounts.clientId, client.clientId));
    await expect(resolveCallWith({ turnId, step: 0, generationId: step?.generationId as string }, { db })).rejects.toBeInstanceOf(MissingApiKeyError);
    expect(fake.to("GET /generation")).toEqual([]);
  });
});

describe("secrets", () => {
  it("never reach an event, an audit entry, a log, a read or an error", async () => {
    const logs = [vi.spyOn(console, "error").mockImplementation(() => {}), vi.spyOn(console, "warn").mockImplementation(() => {}), vi.spyOn(console, "log").mockImplementation(() => {})];
    const thrown: unknown[] = [];
    const attempt = (action: () => Promise<unknown>) => action().catch((error: unknown) => thrown.push(error));
    const secrets: string[] = [MANAGEMENT_KEY, INSTANCE_KEY];
    let readyId = "cli_acc_unknown_for_read";
    let output = "";
    try {
      // Every failure path of the management client, with the management key in the Authorization header.
      for (const status of [401, 403, 404, 429, 500]) {
        const client = newClient();
        await provisionClientAccount(admin, client);
        fake.answer("GET /workspaces/:id", { status, body: { error: { code: status, message: `echo ${MANAGEMENT_KEY}` } } });
        await attempt(() => provisionAccount({ clientId: client.clientId }, last));
        fake.reset();
      }
      const ready = await readyClient();
      readyId = ready.clientId;
      secrets.push(ready.key);
      fake.answer("PATCH /keys/:id", { status: 500, body: { error: { message: `echo ${ready.key}` } } });
      await setClientKeyEnabled(admin, { clientId: ready.clientId, enabled: false });
      // A pasted key: the failures and the success.
      const pastedKey = `sk-or-v1-${randomUUID().replaceAll("-", "")}`;
      secrets.push(pastedKey);
      await attempt(() => setManualKey(admin, { clientId: "cli_acc_leak", key: pastedKey }));
      fake.answer("GET /key", { status: 200, body: { data: { is_management_key: true } } });
      await attempt(() => setManualKey(admin, { clientId: "cli_acc_leak", key: pastedKey }));
      fake.reset();
      fake.keys.set("hash_leak", { hash: "hash_leak", key: pastedKey, workspaceId: "ws", disabled: false });
      await setManualKey(admin, { clientId: "cli_acc_leak", key: pastedKey });
      await attempt(() => startChat({ clientId: "cli_acc_leak_none", botId: "b", purpose: "chat", model: { primary: "m" }, instructions: "i", messages: [{ role: "user", content: "x" }] }, { db, transport: { apiKey: undefined, baseURL: fake.baseURL, keyMode: "instance" } }));
      output = JSON.stringify(logs.map((log) => log.mock.calls));
    } finally {
      for (const log of logs) log.mockRestore();
    }

    const events = await db.execute(sql`select * from plt_events`);
    const audit = await db.execute(sql`select * from plt_audit_log`);
    const reads = await Promise.all(["cli_acc_leak", readyId].map((id) => clientAccount(admin, id)));
    const surfaces = JSON.stringify({
      events: [...events],
      audit: [...audit],
      logs: output,
      thrown: thrown.map((error) => [String(error), error instanceof Error ? [error.message, error.stack, JSON.stringify(error)] : error]),
      reads,
    });
    for (const secret of secrets) expect(surfaces.includes(secret)).toBe(false);
    expect(thrown.length).toBeGreaterThan(0);
    expect(output).toContain("not provisioned");
  });
});
