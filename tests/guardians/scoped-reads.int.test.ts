import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { closeDb, runMigrations } from "@/platform/db";

import {
  adminOnlyReads,
  checkAdminOnlyReadsAsAdmin,
  checkScopedLookups,
  checkScopedReads,
  scopedLookups,
  scopedReads,
  type ClientScope,
  type PageRequest,
  type ScopedLookup,
  type ScopedRead,
} from "./scoped-reads";

const url = inject("testDatabaseUrl");
const db = postgres(url, { max: 1, onnotice: () => {} });

afterAll(async () => {
  await db.end({ timeout: 5 });
  await closeDb();
});

// The registered reads run against the cores' tables; the fixtures use tables
// of their own in this run's database. Numeric ids prove that ids are matched
// as whole values, not only as uuid strings.
beforeAll(async () => {
  await runMigrations(url);
  await db`create table guardian_fixture_items (
    id integer generated always as identity primary key, client_id uuid not null, label text not null)`;
  await db`create table guardian_fixture_records (id uuid primary key default gen_random_uuid(), client_id uuid not null)`;
});
beforeEach(async () => {
  await db`truncate guardian_fixture_items, guardian_fixture_records`;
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

// Fixture lookups by id over a uuid-keyed table: each bug answers an id the
// scope cannot see, or a malformed one, differently from a missing id.
interface LookupBugs {
  unscoped?: boolean;
  forbidsForeign?: boolean;
  unvalidated?: boolean;
  blind?: boolean;
  /** The record's children (seeded markers) of both clients come with it. */
  leaksChildren?: boolean;
  /** The record comes without its children. */
  dropsChildren?: boolean;
}

class FixtureForbiddenError extends Error {
  override name = "FixtureForbiddenError";
}

function fixtureLookup(name: string, bugs: LookupBugs = {}): ScopedLookup {
  const children = new Map<string, string[]>();
  return {
    name,
    async seed(sql, clientA, clientB) {
      for (const clientId of [clientA, clientB]) children.set(clientId, [`child-${crypto.randomUUID()}`]);
      const rows = await sql<{ id: string; client_id: string }[]>`
        insert into guardian_fixture_records ${sql([clientA, clientB].map((clientId) => ({ client_id: clientId })))}
        returning id, client_id`;
      const idOf = (clientId: string) => rows.find((row) => row.client_id === clientId)?.id as string;
      return {
        a: idOf(clientA),
        b: idOf(clientB),
        markers: { a: children.get(clientA) as string[], b: children.get(clientB) as string[] },
      };
    },
    async lookup(sql, scope, id) {
      if (bugs.blind) return null;
      if (!bugs.unvalidated && !/^[0-9a-f-]{36}$/.test(id)) return null;
      const [row] = await sql<{ id: string; client_id: string }[]>`select id, client_id from guardian_fixture_records where id = ${id}`;
      if (!row) return null;
      if (row.client_id !== scope.clientId && !bugs.unscoped) {
        if (bugs.forbidsForeign) throw new FixtureForbiddenError();
        return null;
      }
      const own = bugs.dropsChildren ? [] : (children.get(scope.clientId) ?? []);
      return { ...row, children: bugs.leaksChildren ? [...children.values()].flat() : own };
    },
  };
}

const lookupKeys = async (lookup: ScopedLookup) =>
  [...new Set((await checkScopedLookups(db, [lookup])).map((v) => v.key))].toSorted();

describe("guardian 5: scoped lookups by id", () => {
  // Every core registers its lookups here and each one seeds and reads four times: the default 5 s no longer fits.
  it("finds no leak in the registered lookups", { timeout: 60_000 }, async () => {
    expect(await checkScopedLookups(db, scopedLookups)).toEqual([]);
  });

  it("accepts a lookup that answers foreign and malformed ids like missing ones", async () => {
    expect(await checkScopedLookups(db, [fixtureLookup("correct")])).toEqual([]);
  });

  it("reports a lookup that returns the other client's record", async () => {
    expect(await lookupKeys(fixtureLookup("unscoped", { unscoped: true }))).toEqual(["unscoped [foreign-differs]"]);
  });

  it("reports a lookup that refuses a foreign id but returns null for a missing one", async () => {
    expect(await lookupKeys(fixtureLookup("forbidden", { forbidsForeign: true }))).toEqual(["forbidden [foreign-differs]"]);
  });

  it("reports a lookup that fails on a malformed id", async () => {
    expect(await lookupKeys(fixtureLookup("malformed", { unvalidated: true }))).toEqual(["malformed [malformed-differs]"]);
  });

  it("reports a lookup that cannot find even the client's own record", async () => {
    expect(await lookupKeys(fixtureLookup("blind", { blind: true }))).toEqual(["blind [own-missing]"]);
  });

  it("reports a lookup that returns the other client's children with its own record", async () => {
    expect(await lookupKeys(fixtureLookup("children", { leaksChildren: true }))).toEqual(["children [row-leak]"]);
  });

  it("reports a lookup whose record comes without the seeded children", async () => {
    expect(await lookupKeys(fixtureLookup("dropped", { dropsChildren: true }))).toEqual(["dropped [own-incomplete]"]);
  });
});

describe("guardian 5: admin-only calls, as the admin", () => {
  it("never forbids the admin in the registered calls", async () => {
    expect(await checkAdminOnlyReadsAsAdmin(adminOnlyReads)).toEqual([]);
  });
});
