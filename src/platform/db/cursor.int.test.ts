import { sql } from "drizzle-orm";
import { pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { afterAll, describe, expect, inject, it } from "vitest";

import { createDb } from "./client";
import { afterCursor, cursorAt, toPage } from "./cursor";

// A temporary table with a uuid key, as cores will have, to check that
// cursors work with text ids against a uuid column.
const probe = pgTable("plt_cursor_probe", {
  id: uuid("id").primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull(),
});

const db = createDb(inject("testDatabaseUrl"), { max: 1 });

afterAll(() => db.$client.end({ timeout: 5 }));

describe("keyset pages over a uuid key", () => {
  it("walks rows sharing a timestamp without skipping or repeating", async () => {
    await db.execute(sql`create temp table plt_cursor_probe (id uuid primary key, at timestamptz not null)`);
    const ids = [
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000003",
      "00000000-0000-4000-8000-000000000004",
      "00000000-0000-4000-8000-000000000005",
    ];
    await db.insert(probe).values(ids.map((id) => ({ id, at: sql`'2026-12-01 10:00:00.123456+00'::timestamptz` })));

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const rows = await db
        .select({ id: probe.id, cursorAt: cursorAt(probe.at) })
        .from(probe)
        .where(afterCursor(probe.at, probe.id, cursor))
        .orderBy(sql`${probe.at} desc, ${probe.id} desc`)
        .limit(3);
      const page = toPage(rows, 2, ids.length, (row) => row.id);
      seen.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);

    expect(seen).toEqual(ids.toReversed());
  });
});