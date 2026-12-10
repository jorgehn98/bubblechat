import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createDb } from "@/platform/db/client";
import { encodeCursor, InvalidCursorError } from "@/platform/db/cursor";
import { runMigrations } from "@/platform/db/migrate";

import { InvalidRecordError } from "./codes";
import { countRecentErrors, listEvents, purgeExpiredEvents, record } from "./events";
import { pltEvents } from "./schema";

const url = inject("testDatabaseUrl");
const at = (day: string) => new Date(`2026-11-${day}T12:00:00.000Z`);
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
beforeEach(() => db.delete(pltEvents));
afterAll(() => db.$client.end({ timeout: 5 }));

describe("events", () => {
  it("records ids and codes and lists them newest first with a stable cursor", async () => {
    // Five events in the same instant: only the id breaks the tie, so pages must not skip or repeat any.
    await db.insert(pltEvents).values(
      [1, 2, 3, 4, 5].map((n) => ({
        at: new Date("2026-12-01T10:00:00.123Z"),
        level: "info" as const,
        code: "widget.opened",
        clientId: "cli_a",
        data: { n },
      })),
    );
    expect(await record({ level: "error", code: "tool.failed", clientId: "cli_b", subjectType: "tool", subjectId: "tol_1", data: { status: 502, retry: false, requestId: "req:9f" } }, db)).toBe(true);

    const first = await listEvents({ limit: 2 }, db);
    expect(first.total).toBe(6);
    expect(first.items.map((item) => item.code)).toEqual(["tool.failed", "widget.opened"]);
    expect(first.items[0]).toMatchObject({ level: "error", clientId: "cli_b", subjectType: "tool", subjectId: "tol_1", data: { status: 502, retry: false, requestId: "req:9f" } });

    const seen = [...first.items];
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await listEvents({ limit: 2, cursor }, db);
      expect(page.total).toBe(6);
      seen.push(...page.items);
      cursor = page.nextCursor;
    }
    expect(seen.slice(1).map((item) => item.data.n)).toEqual([5, 4, 3, 2, 1]);
  });

  it("filters by level, code and client, and counts the filtered total", async () => {
    await record({ level: "warn", code: "lead.webhook_failed", clientId: "cli_a" }, db);
    await record({ level: "warn", code: "lead.webhook_failed", clientId: "cli_b" }, db);
    await record({ level: "info", code: "lead.captured", clientId: "cli_a" }, db);

    const page = await listEvents({ level: "warn", clientId: "cli_a", limit: 10 }, db);
    expect(page).toMatchObject({ total: 1, nextCursor: null });
    expect(page.items.map((item) => [item.code, item.clientId])).toEqual([["lead.webhook_failed", "cli_a"]]);
    expect((await listEvents({ code: "lead.webhook_failed", limit: 10 }, db)).total).toBe(2);
  });

  it("filters by core prefix without treating _ or % as wildcards and without matching a longer core name", async () => {
    await record({ level: "info", code: "knowledge.ingest_failed" }, db);
    await record({ level: "info", code: "knowledge.search_degraded" }, db);
    await record({ level: "info", code: "knowledge_extra.other" }, db);
    await record({ level: "info", code: "leads.delivery_failed" }, db);
    await record({ level: "info", code: "ab.x" }, db);
    await record({ level: "info", code: "a_.x" }, db);

    const knowledge = await listEvents({ codePrefix: "knowledge", limit: 10 }, db);
    expect(knowledge.total).toBe(2);
    expect(knowledge.items.map((item) => item.code).toSorted()).toEqual(["knowledge.ingest_failed", "knowledge.search_degraded"]);
    // "a_" must not match "ab.x" as a LIKE pattern would.
    expect((await listEvents({ codePrefix: "a_", limit: 10 }, db)).items.map((item) => item.code)).toEqual(["a_.x"]);
    expect((await listEvents({ codePrefix: "nothing", limit: 10 }, db)).total).toBe(0);
    for (const codePrefix of ["Knowledge", "knowledge.", "100%", "a b", "", "x".repeat(33), "_a"]) {
      await expect(listEvents({ codePrefix, limit: 10 }, db)).rejects.toThrow(InvalidRecordError);
    }
  });

  it("filters by a range of dates, from included and to excluded, and still pages through it", async () => {
    await db.insert(pltEvents).values(
      ["01", "02", "03", "04", "05"].map((day) => ({ at: at(day), level: "info" as const, code: `day.d${day}` })),
    );
    const from = at("02");
    const to = at("05");
    const range = await listEvents({ from, to, limit: 2 }, db);
    expect(range.total).toBe(3);
    expect(range.items.map((item) => item.code)).toEqual(["day.d04", "day.d03"]);
    const rest = await listEvents({ from, to, limit: 2, cursor: range.nextCursor ?? "" }, db);
    expect(rest.items.map((item) => item.code)).toEqual(["day.d02"]);
    expect(rest.nextCursor).toBeNull();
    expect((await listEvents({ from: at("05"), limit: 10 }, db)).items.map((item) => item.code)).toEqual(["day.d05"]);
    expect((await listEvents({ to: at("02"), limit: 10 }, db)).items.map((item) => item.code)).toEqual(["day.d01"]);
  });

  it("keeps working when a cursor from another filter is replayed: it only resumes after its position", async () => {
    await db.insert(pltEvents).values(
      [1, 2, 3, 4].map((n) => ({ at: new Date(`2026-11-0${n}T12:00:00.000Z`), level: n % 2 ? ("info" as const) : ("error" as const), code: `c.n${n}` })),
    );
    const unfiltered = await listEvents({ limit: 1 }, db);
    const replayed = await listEvents({ level: "error", limit: 10, cursor: unfiltered.nextCursor ?? "" }, db);
    expect(replayed.items.map((item) => item.code)).toEqual(["c.n2"]);
    expect(replayed.total).toBe(2);
  });

  it("answers a cursor that does not decode, or whose id is not a number, as an invalid cursor and not as a database error", async () => {
    const position = "2026-11-01T00:00:00.000000Z";
    for (const cursor of [
      "nonsense",
      encodeCursor({ at: position, id: "not-a-number" }),
      encodeCursor({ at: position, id: 5 }, "another-scope"),
    ]) {
      await expect(listEvents({ limit: 10, cursor }, db)).rejects.toThrow(InvalidCursorError);
    }
    expect((await listEvents({ limit: 10, cursor: encodeCursor({ at: position, id: 5 }) }, db)).items).toEqual([]);
  });

  it("returns false instead of throwing when the write fails", async () => {
    const broken = createDb(url.replace(/\/[^/]+$/, "/bubblechat_missing_database"), { max: 1 });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await record({ level: "error", code: "x.failed" }, broken)).toBe(false);
      expect(logged).toHaveBeenCalledWith("Could not record event x.failed: 3D000");
    } finally {
      logged.mockRestore();
      await broken.$client.end({ timeout: 5 });
    }
  });

  it("commits and rolls back with the caller's transaction", async () => {
    await db.transaction(async (tx) => {
      await record({ level: "info", code: "bot.created" }, tx);
    });
    await expect(
      db.transaction(async (tx) => {
        await record({ level: "info", code: "bot.deleted" }, tx);
        throw new Error("command failed");
      }),
    ).rejects.toThrow("command failed");
    expect((await listEvents({ limit: 10 }, db)).items.map((item) => item.code)).toEqual(["bot.created"]);
  });

  it("purges events older than 12 months only", async () => {
    await db.insert(pltEvents).values([
      { at: sql`now() - interval '13 months'`, level: "info", code: "old" },
      { at: sql`now() - interval '11 months'`, level: "info", code: "recent" },
    ]);
    expect(await purgeExpiredEvents(db)).toBe(1);
    const page = await listEvents({ limit: 10 }, db);
    expect(page.items.map((item) => item.code)).toEqual(["recent"]);
  });
});

describe("listEvents total", () => {
  it("is exact with as many rows as the cap, and capped with one more", async () => {
    const add = (n: number) => db.insert(pltEvents).values(Array.from({ length: n }, () => ({ level: "info" as const, code: "widget.opened", data: {} })));
    await add(3);
    expect(await listEvents({ limit: 1, totalCap: 3 }, db)).toMatchObject({ total: 3, totalCapped: false });
    await add(1);
    expect(await listEvents({ limit: 1, totalCap: 3 }, db)).toMatchObject({ total: 3, totalCapped: true });
    expect(await listEvents({ limit: 1 }, db)).toMatchObject({ total: 4, totalCapped: false });
  });
});

describe("countRecentErrors", () => {
  it("counts the errors of the last 24 hours only, and says when there are more than the cap", async () => {
    await db.insert(pltEvents).values([
      { at: sql`now() - interval '1 hour'`, level: "error", code: "a.failed" },
      { at: sql`now() - interval '23 hours'`, level: "error", code: "a.failed" },
      { at: sql`now() - interval '25 hours'`, level: "error", code: "a.failed" },
      { at: sql`now() - interval '1 hour'`, level: "warn", code: "a.slow" },
      { at: sql`now() - interval '1 hour'`, level: "info", code: "a.ok" },
    ]);
    expect(await countRecentErrors({}, db)).toEqual({ count: 2, more: false });
    expect(await countRecentErrors({ cap: 2 }, db)).toEqual({ count: 2, more: false });
    expect(await countRecentErrors({ cap: 1 }, db)).toEqual({ count: 1, more: true });
  });

  it("answers zero for none and caps at 100 by default", async () => {
    expect(await countRecentErrors({}, db)).toEqual({ count: 0, more: false });
    await db.insert(pltEvents).values(Array.from({ length: 101 }, () => ({ level: "error" as const, code: "a.failed" })));
    expect(await countRecentErrors({}, db)).toEqual({ count: 100, more: true });
    await db.delete(pltEvents).where(sql`id in (select id from plt_events limit 1)`);
    expect(await countRecentErrors({}, db)).toEqual({ count: 100, more: false });
  });

  it("refuses a cap outside its range", async () => {
    await expect(countRecentErrors({ cap: 0 }, db)).rejects.toThrow(InvalidRecordError);
    await expect(countRecentErrors({ cap: 1001 }, db)).rejects.toThrow(InvalidRecordError);
  });
});
