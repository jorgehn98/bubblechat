import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { checkScopedReads, scopedReads, type ScopedRead } from "./scoped-reads";

const db = postgres(inject("testDatabaseUrl"), { max: 1, onnotice: () => {} });

afterAll(() => db.end({ timeout: 5 }));

// Fixture reads over a table of their own in this run's database.
beforeAll(async () => {
  await db`create table guardian_fixture_items (id uuid primary key, client_id uuid not null, label text not null)`;
});

const seedTwoRowsEach: ScopedRead["seed"] = async (sql, clientA, clientB) => {
  const rows = [clientA, clientA, clientB, clientB].map((clientId) => ({ id: crypto.randomUUID(), client_id: clientId, label: "x" }));
  await sql`insert into guardian_fixture_items ${sql(rows)}`;
  const idsOf = (clientId: string) => rows.filter((row) => row.client_id === clientId).map((row) => row.id);
  return { a: { ids: idsOf(clientA), total: 2 }, b: { ids: idsOf(clientB), total: 2 } };
};

const scoped: ScopedRead = {
  name: "scoped",
  seed: seedTwoRowsEach,
  async read(sql, scope) {
    const rows = await sql`select id, label from guardian_fixture_items where client_id = ${scope.clientId} order by id`;
    const [count] = await sql<{ total: number }[]>`
      select count(*)::int as total from guardian_fixture_items where client_id = ${scope.clientId}`;
    return { rows, total: count?.total ?? 0 };
  },
};

const leakyRows: ScopedRead = {
  name: "leaky-rows",
  seed: seedTwoRowsEach,
  async read(sql, scope) {
    // The bug under test: the rows ignore the scope (the total does not).
    const rows = await sql`select id, label from guardian_fixture_items order by id`;
    const [count] = await sql<{ total: number }[]>`
      select count(*)::int as total from guardian_fixture_items where client_id = ${scope.clientId}`;
    return { rows, total: count?.total ?? 0 };
  },
};

const leakyTotal: ScopedRead = {
  name: "leaky-total",
  seed: seedTwoRowsEach,
  async read(sql, scope) {
    const rows = await sql`select id, label from guardian_fixture_items where client_id = ${scope.clientId}`;
    // The bug under test: the total counts every client's rows.
    const [count] = await sql<{ total: number }[]>`select count(*)::int as total from guardian_fixture_items`;
    return { rows, total: count?.total ?? 0 };
  },
};

describe("guardian 5: scoped reads", () => {
  it("finds no leak in the registered reads", async () => {
    expect(await checkScopedReads(db, scopedReads)).toEqual([]);
  });

  it("accepts a read that filters rows and totals by client", async () => {
    expect(await checkScopedReads(db, [scoped])).toEqual([]);
  });

  it("reports a read that returns the other client's rows", async () => {
    const keys = (await checkScopedReads(db, [leakyRows])).map((v) => v.key);
    expect(new Set(keys)).toEqual(new Set(["leaky-rows [row-leak]"]));
  });

  it("reports a read whose total counts the other client's rows", async () => {
    const keys = (await checkScopedReads(db, [leakyTotal])).map((v) => v.key);
    expect(new Set(keys)).toEqual(new Set(["leaky-total [total-leak]"]));
  });
});