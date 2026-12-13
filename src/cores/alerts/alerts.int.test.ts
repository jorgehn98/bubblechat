import { createHash, randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { archiveClient, createClient, restoreClient } from "@/cores/clients";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, type Scope } from "@/platform/domain";
import { countRecentErrors, listEvents } from "@/platform/events";

import { alertKeyStatus, alertSummaries, createAlertKey, deleteAlert, getAlert, ingestAlert, purgeExpired, regenerateAlertKey, revokeAlertKey } from ".";
import { resetAlertLimits } from "./alerts";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const db = () => getDb();
const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db().execute<T>(query))];
const tag = () => randomUUID().slice(0, 8);
const marker = (name: string) => `mk-${name}-${tag()}`;

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
beforeEach(() => resetAlertLimits());
afterEach(() => vi.restoreAllMocks());
afterAll(() => closeDb());

async function newClient() {
  const clientId = (await createClient(admin, { name: `Alerts ${tag()}` })).id;
  return { clientId, key: (await createAlertKey(admin, clientId)).key };
}

const newBot = async (clientId: string) => (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;

const body = (overrides: Record<string, unknown> = {}) => ({ level: "error", source: "n8n", title: `Workflow failed ${tag()}`, ...overrides });

async function accepted(key: string, sent: Record<string, unknown>): Promise<string> {
  const result = await ingestAlert({ key, body: sent });
  if (result.kind !== "accepted") throw new Error(`expected accepted, got ${JSON.stringify(result)}`);
  return result.id;
}

const alertRows = (clientId: string) =>
  rows<{ id: string; occurrences: number; detail: string | null; url: string | null; title: string; bot_id: string | null; level: string }>(
    sql`select id, occurrences, detail, url, title, bot_id, level from alr_alerts where client_id = ${clientId} order by received_at, id`,
  );
/**
 * The groups of a client's alerts: how many rows, their total count and the latest detail. A run that crosses a
 * UTC hour splits one group in two rows; each row still has exactly one event, and no count is lost.
 */
async function groupsOf(clientId: string) {
  const all = await alertRows(clientId);
  return { rows: all.length, occurrences: all.reduce((sum, row) => sum + row.occurrences, 0) };
}
const receivedEvents = async (clientId: string) => (await listEvents({ code: "alerts.received", clientId, limit: 100 })).items;

describe("the alerts key", () => {
  it("is returned once and only its SHA-256 and first characters are stored", async () => {
    const { clientId, key } = await newClient();
    expect(key).toMatch(/^bcalr_[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(key.slice("bcalr_".length), "base64url")).toHaveLength(32);
    const [row] = await rows(sql`select * from alr_endpoints where client_id = ${clientId}`);
    expect(row).toMatchObject({ key_hash: createHash("sha256").update(key).digest("hex"), prefix: key.slice(0, 12), revoked_at: null, last_received_at: null });
    expect(await alertKeyStatus(admin, clientId)).toEqual({ status: "active", prefix: key.slice(0, 12), createdAt: expect.any(Date), lastReceivedAt: null, revokedAt: null });
  });

  it("refuses a second active key, and a client that does not exist", async () => {
    const { clientId } = await newClient();
    await expect(createAlertKey(admin, clientId)).rejects.toThrow(new ConflictError("key_exists"));
    await expect(createAlertKey(admin, randomUUID())).rejects.toThrow(NotFoundError);
    await expect(createAlertKey(admin, "not-a-uuid")).rejects.toThrow(NotFoundError);
    expect(await rows(sql`select 1 from alr_endpoints where client_id = ${clientId}`)).toHaveLength(1);
  });

  it("stops working at once when regenerated or revoked, and a new one can be created after revoking", async () => {
    const { clientId, key } = await newClient();
    await accepted(key, body());

    const { key: second } = await regenerateAlertKey(admin, clientId);
    expect(second).not.toBe(key);
    expect(await ingestAlert({ key, body: body() })).toEqual({ kind: "unauthorized" });
    await accepted(second, body());

    await revokeAlertKey(admin, clientId);
    expect(await ingestAlert({ key: second, body: body() })).toEqual({ kind: "unauthorized" });
    expect(await alertKeyStatus(admin, clientId)).toMatchObject({ status: "revoked", revokedAt: expect.any(Date) });
    await expect(regenerateAlertKey(admin, clientId)).rejects.toThrow(NotFoundError);
    // Revoking again changes nothing and records nothing.
    await revokeAlertKey(admin, clientId);
    expect(await rows(sql`select 1 from plt_audit_log where client_id = ${clientId} and action = 'alerts.key_revoke'`)).toHaveLength(1);

    const { key: third } = await createAlertKey(admin, clientId);
    await accepted(third, body());
    expect(await alertKeyStatus(admin, clientId)).toMatchObject({ status: "active", revokedAt: null });
  });

  it("answers no key at all as not found, and has no status", async () => {
    const clientId = (await createClient(admin, { name: `Alerts ${tag()}` })).id;
    expect(await alertKeyStatus(admin, clientId)).toBeNull();
    await expect(regenerateAlertKey(admin, clientId)).rejects.toThrow(NotFoundError);
    await expect(revokeAlertKey(admin, clientId)).rejects.toThrow(NotFoundError);
  });

  it("notes the last reception at most once a minute", async () => {
    const { clientId, key } = await newClient();
    await accepted(key, body());
    const first = (await alertKeyStatus(admin, clientId))?.lastReceivedAt;
    expect(first).toBeInstanceOf(Date);
    await db().execute(sql`update alr_endpoints set last_received_at = now() - interval '50 seconds' where client_id = ${clientId}`);
    const recent = (await alertKeyStatus(admin, clientId))?.lastReceivedAt;
    await accepted(key, body());
    expect((await alertKeyStatus(admin, clientId))?.lastReceivedAt).toEqual(recent);
    await db().execute(sql`update alr_endpoints set last_received_at = now() - interval '61 seconds' where client_id = ${clientId}`);
    await accepted(key, body());
    expect((await alertKeyStatus(admin, clientId))?.lastReceivedAt?.getTime()).toBeGreaterThan(recent!.getTime());
  });
});

describe("ingestAlert", () => {
  it("stores the alert and its event of ids alone in one go, and raises the errors of the last 24 hours by one", async () => {
    const { clientId, key } = await newClient();
    const botId = await newBot(clientId);
    const before = await countRecentErrors({ cap: 1000 });
    const id = await accepted(key, body({ detail: "Row 4 is empty", url: "https://n8n.example.com/execution/9", at: "2026-12-13T10:00:00Z", botId }));

    expect(await getAlert(admin, id)).toEqual({
      id,
      clientId,
      botId,
      level: "error",
      source: "n8n",
      title: expect.stringMatching(/^Workflow failed /),
      detail: "Row 4 is empty",
      url: "https://n8n.example.com/execution/9",
      declaredAt: new Date("2026-12-13T10:00:00Z"),
      receivedAt: expect.any(Date),
      lastReceivedAt: expect.any(Date),
      occurrences: 1,
    });
    expect(await receivedEvents(clientId)).toEqual([
      expect.objectContaining({ level: "error", code: "alerts.received", clientId, subjectType: "alert", subjectId: id, data: { botId } }),
    ]);
    expect(await countRecentErrors({ cap: 1000 })).toEqual({ count: before.count + 1, more: false });
    const filtered = await listEvents({ level: "error", codePrefix: "alerts", clientId, limit: 10 });
    expect(filtered.items.map((event) => event.subjectId)).toEqual([id]);
  });

  it("records a warning as warn and an alert without a bot with no data", async () => {
    const { clientId, key } = await newClient();
    const id = await accepted(key, body({ level: "warning" }));
    expect(await receivedEvents(clientId)).toEqual([expect.objectContaining({ level: "warn", subjectId: id, data: {} })]);
  });

  it("groups ten equal alerts of one hour in one row with the last detail and one event; the next hour opens another", async () => {
    const { clientId, key } = await newClient();
    const same = body();
    const ids = [];
    for (let i = 1; i <= 10; i++) ids.push(await accepted(key, { ...same, detail: `attempt ${i}`, ...(i === 10 ? {} : { url: "https://n8n.example.com/x" }) }));
    const first = await groupsOf(clientId);
    // One row, unless the run crossed an hour: then two, each with its own event.
    expect(first.rows).toBe(new Set(ids).size);
    expect(first.rows).toBeLessThanOrEqual(2);
    expect(first.occurrences).toBe(10);
    expect(await receivedEvents(clientId)).toHaveLength(first.rows);
    expect(await getAlert(admin, ids[9]!)).toMatchObject({ detail: "attempt 10", url: null });

    // A different level, bot or title is another group.
    const botId = await newBot(clientId);
    await accepted(key, { ...same, level: "warning" });
    await accepted(key, { ...same, botId });
    await accepted(key, { ...same, title: `${same.title} again` });
    expect(await alertRows(clientId)).toHaveLength(first.rows + 3);

    // The first group's hour is over: the same alert now opens a new row and a new event.
    await db().execute(sql`update alr_alerts set hour = hour - interval '1 hour' where id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
    const next = await accepted(key, same);
    expect(ids).not.toContain(next);
    expect(await receivedEvents(clientId)).toHaveLength(first.rows + 4);
  });

  it("neither duplicates the row nor loses a count when equal alerts arrive at once", async () => {
    const { clientId, key } = await newClient();
    const same = body();
    // Open the connections first, so the inserts really overlap.
    await Promise.all(Array.from({ length: 8 }, () => db().execute(sql`select pg_sleep(0.05)`)));
    const results = await Promise.all(Array.from({ length: 20 }, () => ingestAlert({ key, body: same })));
    expect(results.every((result) => result.kind === "accepted")).toBe(true);
    const groups = await groupsOf(clientId);
    expect(groups.occurrences).toBe(20);
    expect(groups.rows).toBeLessThanOrEqual(2);
    expect(await receivedEvents(clientId)).toHaveLength(groups.rows);
  });

  it("answers a missing, malformed, unknown or revoked key, and one of an archived client, the same; restoring brings it back", async () => {
    const { clientId, key } = await newClient();
    const revoked = await newClient();
    await revokeAlertKey(admin, revoked.clientId);
    for (const candidate of ["", "nope", `bcalr_${"A".repeat(43)}`, `${key}a`, key.slice(0, -1), `bcmcp_${key.slice(6)}`, revoked.key, "' or 1=1 --"]) {
      expect(await ingestAlert({ key: candidate, body: body() })).toEqual({ kind: "unauthorized" });
    }
    await archiveClient(admin, clientId);
    expect(await ingestAlert({ key, body: body() })).toEqual({ kind: "unauthorized" });
    await restoreClient(admin, clientId);
    await accepted(key, body());
    expect(await alertRows(clientId)).toHaveLength(1);
    expect(await alertRows(revoked.clientId)).toEqual([]);
  });

  it("refuses an unknown bot and another client's bot alike, storing nothing", async () => {
    const { clientId, key } = await newClient();
    const other = await newClient();
    const foreignBot = await newBot(other.clientId);
    expect(await ingestAlert({ key, body: body({ botId: randomUUID() }) })).toEqual({ kind: "bot_not_found" });
    expect(await ingestAlert({ key, body: body({ botId: foreignBot }) })).toEqual({ kind: "bot_not_found" });
    expect(await alertRows(clientId)).toEqual([]);
    expect(await receivedEvents(clientId)).toEqual([]);
  });

  it("refuses an invalid body with its fields and codes, storing nothing", async () => {
    const { clientId, key } = await newClient();
    expect(await ingestAlert({ key, body: body({ level: "fatal", url: "javascript:alert(1)" }) })).toEqual({
      kind: "invalid",
      fields: { level: "invalid", url: "invalid_url" },
    });
    expect(await ingestAlert({ key, body: undefined })).toEqual({ kind: "invalid", fields: { input: "invalid" } });
    expect(await alertRows(clientId)).toEqual([]);
  });

  it("stores nothing and fails when the event of a new group cannot be written, so the sender can retry", async () => {
    const { clientId, key } = await newClient();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await db().execute(sql.raw("create function alerts_test_no_event() returns trigger language plpgsql as $$ begin raise exception 'cut'; end $$"));
    await db().execute(sql.raw(`create trigger alerts_test_no_event before insert on plt_events for each row when (new.client_id = '${clientId}') execute function alerts_test_no_event()`));
    try {
      await expect(ingestAlert({ key, body: body() })).rejects.toThrow("alert event not recorded");
    } finally {
      await db().execute(sql.raw("drop trigger alerts_test_no_event on plt_events"));
      await db().execute(sql.raw("drop function alerts_test_no_event()"));
    }
    expect(logged.mock.calls).toEqual([["Could not record event alerts.received: P0001"]]);
    expect(await alertRows(clientId)).toEqual([]);
    expect(await receivedEvents(clientId)).toEqual([]);
  });

  it("still accepts a stored alert when its reception cannot be noted on the key, logging a code alone", async () => {
    const { clientId, key } = await newClient();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await db().execute(sql.raw("create function alerts_test_no_note() returns trigger language plpgsql as $$ begin raise exception 'cut'; end $$"));
    await db().execute(sql.raw(`create trigger alerts_test_no_note before update on alr_endpoints for each row when (old.client_id = '${clientId}') execute function alerts_test_no_note()`));
    let result;
    try {
      result = await ingestAlert({ key, body: body() });
    } finally {
      await db().execute(sql.raw("drop trigger alerts_test_no_note on alr_endpoints"));
      await db().execute(sql.raw("drop function alerts_test_no_note()"));
    }
    expect(result).toMatchObject({ kind: "accepted" });
    expect(logged.mock.calls).toEqual([["Could not note an alert reception: P0001"]]);
    expect(await alertRows(clientId)).toHaveLength(1);
    expect(await receivedEvents(clientId)).toHaveLength(1);
  });

  it("takes 120 alerts a minute per key, then refuses with the seconds to wait and one event for the window", async () => {
    const { clientId, key } = await newClient();
    const other = await newClient();
    const same = body();
    for (let i = 0; i < 120; i++) await accepted(key, same);
    const refused = await ingestAlert({ key, body: same });
    expect(refused).toMatchObject({ kind: "limited", retryAfterSeconds: expect.any(Number) });
    expect((refused as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThan(0);
    expect((refused as { retryAfterSeconds: number }).retryAfterSeconds).toBeLessThanOrEqual(60);
    expect((await ingestAlert({ key, body: same })).kind).toBe("limited");
    await accepted(other.key, body());

    expect((await groupsOf(clientId)).occurrences).toBe(120);
    const [endpoint] = await rows<{ id: string }>(sql`select id from alr_endpoints where client_id = ${clientId}`);
    expect((await listEvents({ code: "alerts.rate_limited", clientId, limit: 10 })).items).toEqual([
      expect.objectContaining({ level: "warn", clientId, subjectType: "alert_key", subjectId: endpoint!.id, data: {} }),
    ]);
  });

  it("writes no key and no text of the body to events or audit, and audits the key and deletions without values", async () => {
    const { clientId, key } = await newClient();
    const text = { source: marker("source"), title: marker("title"), detail: `${marker("detail")} ana@example.test`, url: `https://n8n.example.com/${marker("url")}` };
    const id = await accepted(key, { level: "error", ...text });
    const { key: second } = await regenerateAlertKey(admin, clientId);
    await revokeAlertKey(admin, clientId);
    await deleteAlert(admin, id);

    const audit = await rows(sql`select actor_type, actor_id, subject_type, client_id, action, fields from plt_audit_log where client_id = ${clientId} and action like 'alerts.%' order by id`);
    expect(audit).toEqual([
      { actor_type: "admin", actor_id: admin.userId, subject_type: "alert_key", client_id: clientId, action: "alerts.key_create", fields: ["key"] },
      { actor_type: "admin", actor_id: admin.userId, subject_type: "alert_key", client_id: clientId, action: "alerts.key_regenerate", fields: ["key"] },
      { actor_type: "admin", actor_id: admin.userId, subject_type: "alert_key", client_id: clientId, action: "alerts.key_revoke", fields: ["revokedAt"] },
      { actor_type: "admin", actor_id: admin.userId, subject_type: "alert", client_id: clientId, action: "alerts.delete", fields: [] },
    ]);
    const everything = JSON.stringify([await rows(sql`select * from plt_audit_log`), await rows(sql`select * from plt_events`)]);
    for (const value of [...Object.values(text), "ana@example.test", key.slice(6), second.slice(6)]) expect(everything).not.toContain(value);
  });
});

describe("the admin's reads and deletion", () => {
  it("give the source and title of a list of alerts, leaving out what does not exist", async () => {
    const { key } = await newClient();
    const one = await accepted(key, body({ source: "Make", title: "Scenario stopped" }));
    const two = await accepted(key, body({ source: "n8n", title: "Mail bounced" }));
    expect(await alertSummaries(admin, [one, two.toUpperCase(), randomUUID()])).toEqual({
      [one]: { source: "Make", title: "Scenario stopped" },
      [two]: { source: "n8n", title: "Mail bounced" },
    });
    expect(await alertSummaries(admin, [])).toEqual({});
  });

  it("delete one alert and answer a deleted, unknown or malformed id as missing", async () => {
    const { clientId, key } = await newClient();
    const id = await accepted(key, body());
    await deleteAlert(admin, id);
    expect(await getAlert(admin, id)).toBeNull();
    expect(await alertSummaries(admin, [id])).toEqual({});
    // Its event stays, for Activity to show the alert as deleted.
    expect(await receivedEvents(clientId)).toHaveLength(1);
    for (const missing of [id, randomUUID(), "not-a-uuid"]) await expect(deleteAlert(admin, missing)).rejects.toThrow(NotFoundError);
    expect(await getAlert(admin, "not-a-uuid")).toBeNull();
  });

  it("are refused to a client user, who changes nothing", async () => {
    const { clientId, key } = await newClient();
    const id = await accepted(key, body());
    const client: Scope = { kind: "client", userId: randomUUID(), clientId };
    for (const call of [
      () => createAlertKey(client, clientId),
      () => regenerateAlertKey(client, clientId),
      () => revokeAlertKey(client, clientId),
      () => alertKeyStatus(client, clientId),
      () => getAlert(client, id),
      () => alertSummaries(client, [id]),
      () => deleteAlert(client, id),
    ]) {
      await expect(call()).rejects.toThrow(ForbiddenError);
    }
    await accepted(key, body());
    expect(await getAlert(admin, id)).not.toBeNull();
  });
});

describe("retention", () => {
  it("purges in batches what was received more than 90 days ago, and counts it first", async () => {
    // Other files may have left nothing due, but this one must start from zero to count.
    while ((await purgeExpired({ limit: 500 })).deleted > 0);
    const { clientId, key } = await newClient();
    const old = await Promise.all([1, 2, 3].map((i) => accepted(key, body({ title: `old ${i}` }))));
    const kept = await accepted(key, body({ title: "recent" }));
    await db().execute(sql`update alr_alerts set received_at = now() - interval '90 days' - interval '1 minute' where id in (${sql.join(old.map((id) => sql`${id}`), sql`, `)})`);
    await db().execute(sql`update alr_alerts set received_at = now() - interval '90 days' + interval '1 minute' where id = ${kept}`);

    expect(await purgeExpired({ countOnly: true })).toEqual({ due: 3 });
    expect(await purgeExpired({ limit: 2 })).toEqual({ deleted: 2 });
    expect(await purgeExpired({ limit: 2 })).toEqual({ deleted: 1 });
    expect((await alertRows(clientId)).map((row) => row.id)).toEqual([kept]);
  });

  it("goes with the client when the client is deleted", async () => {
    const { clientId, key } = await newClient();
    await accepted(key, body());
    await db().execute(sql`delete from cli_clients where id = ${clientId}`);
    expect(await rows(sql`select 1 from alr_endpoints where client_id = ${clientId}`)).toEqual([]);
    expect(await alertRows(clientId)).toEqual([]);
  });
});