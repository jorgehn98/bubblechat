import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { createDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";

import { auditFor, listAudit, purgeExpiredAudit, record } from "./audit";
import { pltAuditLog } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
beforeEach(() => db.delete(pltAuditLog));
afterAll(() => db.$client.end({ timeout: 5 }));

const admin = { type: "admin", id: "usr_admin" } as const;

describe("audit", () => {
  it("records who changed which fields and pages a subject's history newest first", async () => {
    const bot = { type: "bot", id: "bot_1", clientId: "cli_a" };
    await record(admin, bot, { action: "bot.create" }, db);
    await record(admin, bot, { action: "bot.update", fields: ["prompt", "modelId"] }, db);
    await record({ type: "user", id: "usr_2" }, bot, { action: "bot.update", fields: ["name"] }, db);
    await record(admin, { type: "bot", id: "bot_2", clientId: "cli_a" }, { action: "bot.create" }, db);

    const first = await auditFor({ type: "bot", id: "bot_1" }, { limit: 2 }, db);
    expect(first.total).toBe(3);
    expect(first.items).toMatchObject([
      { actor: { type: "user", id: "usr_2" }, subject: bot, change: { action: "bot.update", fields: ["name"] } },
      { actor: admin, change: { action: "bot.update", fields: ["prompt", "modelId"] } },
    ]);
    const second = await auditFor({ type: "bot", id: "bot_1" }, { limit: 2, cursor: first.nextCursor ?? "" }, db);
    expect(second).toMatchObject({ total: 3, nextCursor: null, items: [{ change: { action: "bot.create", fields: [] } }] });
  });

  it("lists by client", async () => {
    await record(admin, { type: "bot", id: "bot_1", clientId: "cli_a" }, { action: "bot.create" }, db);
    await record(admin, { type: "bot", id: "bot_2", clientId: "cli_b" }, { action: "bot.create" }, db);
    await record({ type: "system", id: "retention" }, { type: "instance", id: "main" }, { action: "settings.update" }, db);

    expect((await listAudit({ limit: 10 }, db)).total).toBe(3);
    const clientA = await listAudit({ clientId: "cli_a", limit: 10 }, db);
    expect(clientA.items.map((item) => item.subject.id)).toEqual(["bot_1"]);
    expect(clientA.total).toBe(1);
  });

  it("leaves no entry when the command's transaction rolls back", async () => {
    await expect(
      db.transaction(async (tx) => {
        await record(admin, { type: "bot", id: "bot_1" }, { action: "bot.update", fields: ["prompt"] }, tx);
        throw new Error("command failed");
      }),
    ).rejects.toThrow("command failed");
    expect((await listAudit({ limit: 10 }, db)).total).toBe(0);

    await db.transaction(async (tx) => {
      await record(admin, { type: "bot", id: "bot_1" }, { action: "bot.update", fields: ["prompt"] }, tx);
    });
    expect((await listAudit({ limit: 10 }, db)).total).toBe(1);
  });

  it("throws when the write fails", async () => {
    const broken = createDb(url.replace(/\/[^/]+$/, "/bubblechat_missing_database"), { max: 1 });
    try {
      await expect(record(admin, { type: "bot", id: "bot_1" }, { action: "bot.create" }, broken)).rejects.toThrow(/Failed query/);
    } finally {
      await broken.$client.end({ timeout: 5 });
    }
  });

  it("purges entries older than 12 months only", async () => {
    const base = { actorType: "admin" as const, actorId: "usr_admin", subjectType: "bot", subjectId: "bot_1" };
    await db.insert(pltAuditLog).values([
      { ...base, at: sql`now() - interval '13 months'`, action: "old" },
      { ...base, at: sql`now() - interval '11 months'`, action: "recent" },
    ]);
    expect(await purgeExpiredAudit(db)).toBe(1);
    expect((await listAudit({ limit: 10 }, db)).items.map((item) => item.change.action)).toEqual(["recent"]);
  });
});