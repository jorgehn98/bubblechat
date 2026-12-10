import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { createDb } from "@/platform/db/client";
import { encodeCursor, InvalidCursorError } from "@/platform/db/cursor";
import { runMigrations } from "@/platform/db/migrate";

import { InvalidRecordError } from "@/platform/events/codes";

import { auditFor, listAudit, purgeExpiredAudit, record } from "./audit";
import { pltAuditLog } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
beforeEach(() => db.delete(pltAuditLog));
afterAll(() => db.$client.end({ timeout: 5 }));

const admin = { type: "admin", id: "usr_admin" } as const;
const at = (day: string) => new Date(`2026-11-${day}T12:00:00.000Z`);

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

  it("counts the total up to the cap: exact with as many rows, capped with one more", async () => {
    for (let n = 0; n < 3; n += 1) await record(admin, { type: "bot", id: "bot_1" }, { action: "bot.create" }, db);
    expect(await listAudit({ limit: 1, totalCap: 3 }, db)).toMatchObject({ total: 3, totalCapped: false });
    expect(await listAudit({ limit: 1, totalCap: 2 }, db)).toMatchObject({ total: 2, totalCapped: true });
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

  it("filters by actor, type of subject and dates, alone and together", async () => {
    const row = (day: string, actorType: "admin" | "user" | "system", actorId: string, subjectType: string, clientId: string | null) => ({
      at: at(day),
      actorType,
      actorId,
      subjectType,
      subjectId: `${subjectType}_${day}`,
      clientId,
      action: `act.d${day}`,
    });
    await db.insert(pltAuditLog).values([
      row("01", "admin", "usr_admin", "bot", "cli_a"),
      row("02", "user", "usr_2", "bot", "cli_a"),
      row("03", "system", "leads", "lead", "cli_a"),
      row("04", "admin", "usr_admin", "client", "cli_b"),
      row("05", "admin", "usr_admin", "bot", "cli_b"),
    ]);
    const actions = async (filter: Parameters<typeof listAudit>[0]) => (await listAudit(filter, db)).items.map((item) => item.change.action);

    expect(await actions({ actorType: "admin", limit: 10 })).toEqual(["act.d05", "act.d04", "act.d01"]);
    expect(await actions({ actorType: "system", limit: 10 })).toEqual(["act.d03"]);
    expect(await actions({ actorId: "usr_2", limit: 10 })).toEqual(["act.d02"]);
    expect(await actions({ subjectType: "bot", limit: 10 })).toEqual(["act.d05", "act.d02", "act.d01"]);
    expect(await actions({ from: at("02"), to: at("05"), limit: 10 })).toEqual(["act.d04", "act.d03", "act.d02"]);
    expect(await actions({ clientId: "cli_a", actorType: "admin", subjectType: "bot", from: at("01"), to: at("02"), limit: 10 })).toEqual(["act.d01"]);

    const paged = await listAudit({ subjectType: "bot", limit: 2 }, db);
    expect(paged.total).toBe(3);
    const rest = await listAudit({ subjectType: "bot", limit: 2, cursor: paged.nextCursor ?? "" }, db);
    expect(rest.items.map((item) => item.change.action)).toEqual(["act.d01"]);
    expect((await listAudit({ actorId: "nobody", limit: 10 }, db)).total).toBe(0);
    for (const filter of [{ actorType: "root" }, { actorId: "a b" }, { subjectType: "Bot" }, { from: new Date("nope") }]) {
      await expect(listAudit({ ...filter, limit: 10 } as never, db)).rejects.toThrow(InvalidRecordError);
    }
  });

  it("answers a cursor that does not decode, or whose id is not a number, as an invalid cursor and not as a database error", async () => {
    const position = "2026-11-01T00:00:00.000000Z";
    for (const cursor of [
      "nonsense",
      encodeCursor({ at: position, id: "not-a-number" }),
      encodeCursor({ at: position, id: 5 }, "another-scope"),
    ]) {
      await expect(listAudit({ limit: 10, cursor }, db)).rejects.toThrow(InvalidCursorError);
    }
    expect((await listAudit({ limit: 10, cursor: encodeCursor({ at: position, id: 5 }) }, db)).items).toEqual([]);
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