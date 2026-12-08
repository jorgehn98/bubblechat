import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";

import { listEvents, purgeExpiredEvents, record } from "./events";
import { pltEvents } from "./schema";

const url = inject("testDatabaseUrl");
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