import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { checkScopedReads, scopedReads, type ClientScope, type PageRequest, type ScopedRead } from "./scoped-reads";

const db = postgres(inject("testDatabaseUrl"), { max: 1, onnotice: () => {} });

afterAll(() => db.end({ timeout: 5 }));

// Fixture reads over a table of their own in this run's database. Numeric ids
// prove that ids are matched as whole values, not only as uuid strings.
beforeAll(async () => {
  await db`create table guardian_fixture_items (
    id integer generated always as identity primary key, client_id uuid not null, label text not null)`;
});
beforeEach(async () => {
  await db`truncate guardian_fixture_items`;
});

const seed: ScopedRead["seed"] = async (sql, clientA, clientB) => {
  const rows = [clientA, clientA, clientB, clientB].map((clientId) => ({
    client_id: clientId,
    label: `marker-${crypto.randomUUID()}`,
  }));
  const inserted = await sql<{ id: number; client_id: string; label: string }[]>`
    insert into guardian_fixture_items ${sql(rows)} returning id, client_id, label`;
  const of = (clientId: string) => {
    const own = inserted.filter((row) => row.client_id === clientId);
    return { ids: own.map((row) => row.id), total: own.length, markers: own.map((row) => row.label) };
  };
  return { a: of(clientA), b: of(clientB) };
};

class FixtureCursorError extends Error {
  override name = "FixtureCursorError";
}

interface Bugs {
  firstPageUnscoped?: boolean;
  laterPagesUnscoped?: boolean;
  totalUnscoped?: boolean;
  labelsOnly?: boolean;
  cursorUnbound?: boolean;
}

/** A keyset-paginated read whose cursor names its client; each bug switches off one protection. */
function fixtureRead(name: string, bugs: Bugs = {}): ScopedRead {
  return {
    name,
    seed,
    async read(sql: Sql, scope: ClientScope, { cursor, limit }: PageRequest) {
      let after = 0;
      if (cursor !== undefined) {
        let decoded: { c?: unknown; after?: unknown };
        try {
          decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
        } catch {
          throw new FixtureCursorError();
        }
        if (typeof decoded.after !== "number") throw new FixtureCursorError();
        if (!bugs.cursorUnbound && decoded.c !== scope.clientId) throw new FixtureCursorError();
        after = decoded.after;
      }
      const scoped = cursor === undefined ? !bugs.firstPageUnscoped : !bugs.laterPagesUnscoped;
      const filter = scoped ? sql`and client_id = ${scope.clientId}` : sql``;
      const rows = await sql<{ id: number; label: string }[]>`
        select id, label from guardian_fixture_items where id > ${after} ${filter} order by id limit ${limit + 1}`;
      const [count] = await sql<{ total: number }[]>`
        select count(*)::int as total from guardian_fixture_items
        ${bugs.totalUnscoped ? sql`` : sql`where client_id = ${scope.clientId}`}`;
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const nextCursor =
        rows.length > limit && last ? Buffer.from(JSON.stringify({ c: scope.clientId, after: last.id })).toString("base64url") : null;
      return { rows: bugs.labelsOnly ? page.map(({ label }) => ({ label })) : page, total: count?.total ?? 0, nextCursor };
    },
  };
}

const keysOf = async (read: ScopedRead) => [...new Set((await checkScopedReads(db, [read])).map((v) => v.key))].toSorted();

describe("guardian 5: scoped reads", () => {
  it("finds no leak in the registered reads", async () => {
    expect(await checkScopedReads(db, scopedReads)).toEqual([]);
  });

  it("accepts a read that scopes rows, totals and cursors", async () => {
    expect(await checkScopedReads(db, [fixtureRead("correct")])).toEqual([]);
  });

  it("reports a first page that ignores the scope", async () => {
    expect(await keysOf(fixtureRead("first-page", { firstPageUnscoped: true }))).toEqual([
      "first-page [row-count]",
      "first-page [row-leak]",
    ]);
  });

  it("reports a leak that only shows from page 2, where the cursor branch drops the filter", async () => {
    expect(await keysOf(fixtureRead("page-two", { laterPagesUnscoped: true }))).toEqual([
      "page-two [row-count]",
      "page-two [row-leak]",
    ]);
  });

  it("reports a total that counts the other client's rows", async () => {
    expect(await keysOf(fixtureRead("total", { totalUnscoped: true }))).toEqual(["total [total-leak]"]);
  });

  it("reports a leak without ids through the seeded markers", async () => {
    expect(await keysOf(fixtureRead("markers", { firstPageUnscoped: true, labelsOnly: true }))).toEqual([
      "markers [row-count]",
      "markers [row-leak]",
    ]);
  });

  it("reports a cursor that another client can replay", async () => {
    expect(await keysOf(fixtureRead("cursor", { cursorUnbound: true }))).toEqual(["cursor [cursor-crossing]"]);
  });

  it("rejects a seed too small to exercise paging", async () => {
    const small: ScopedRead = {
      ...fixtureRead("small"),
      seed: async () => ({ a: { ids: [1], total: 1, markers: ["m"] }, b: { ids: [2], total: 1, markers: ["n"] } }),
    };
    expect(await keysOf(small)).toEqual(["small [weak-seed]"]);
  });
});