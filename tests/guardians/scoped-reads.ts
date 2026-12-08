import { randomUUID } from "node:crypto";

import type { Sql } from "postgres";

import type { Violation } from "./project";

/**
 * Guardian 5: a client-scoped read never returns another client's data: not in
 * its rows, its totals, its cursors, nor by replaying another client's cursor.
 * Each core with client-scoped reads registers a case here (none today); the
 * harness seeds two clients and reads as each of them, one row per page.
 */
export interface ClientScope {
  readonly kind: "client";
  readonly clientId: string;
}

export interface SeededClient {
  /** Ids of this client's rows (strings or numbers); none may appear in the other client's pages. */
  readonly ids: readonly (string | number)[];
  /** Rows the client's own read must return across all pages, and the total it must report. */
  readonly total: number;
  /** Unique strings seeded into text columns the read projects, so leaks without ids are caught too. */
  readonly markers: readonly string[];
}

export interface PageRequest {
  readonly cursor?: string;
  readonly limit: number;
}

export interface ReadPage {
  readonly rows: readonly unknown[];
  readonly total: number;
  readonly nextCursor: string | null;
}

export interface ScopedRead {
  name: string;
  /** Seeds at least two rows and one marker per client, and returns what each must see. */
  seed(db: Sql, clientA: string, clientB: string): Promise<{ a: SeededClient; b: SeededClient }>;
  /** Runs the read as the client in `scope`; adapt the core's read model to rows, total and cursor. */
  read(db: Sql, scope: ClientScope, page: PageRequest): Promise<ReadPage>;
}

export const scopedReads: ScopedRead[] = [];

/** A cursor no read can accept; another client's cursor must be treated exactly like it. */
export const invalidCursor = "invalid-cursor";

export async function checkScopedReads(db: Sql, reads: readonly ScopedRead[]): Promise<Violation[]> {
  const violations: Violation[] = [];
  for (const read of reads) {
    const report = (reason: string, message: string) =>
      violations.push({ guardian: "scoped-reads", key: `${read.name} [${reason}]`, message: `${read.name}: ${message}` });
    const clientA = randomUUID();
    const clientB = randomUUID();
    const seeded = await read.seed(db, clientA, clientB);
    if ([seeded.a, seeded.b].some((s) => s.ids.length < 2 || s.total < 2 || s.markers.length === 0)) {
      report("weak-seed", "seed at least two rows and one marker per client, or paging and cursors go unchecked");
      continue;
    }
    const clients = [
      { id: clientA, own: seeded.a, other: { id: clientB, ...seeded.b } },
      { id: clientB, own: seeded.b, other: { id: clientA, ...seeded.a } },
    ];
    for (const { id, own, other } of clients) {
      const scope: ClientScope = { kind: "client", clientId: id };
      const foreign = { ids: other.ids, markers: [other.id, ...other.markers] };
      let rows = 0;
      let firstCursor: string | undefined;
      let cursor: string | undefined;
      // Bounded: a read that never exhausts would otherwise hang the suite.
      for (let pages = 0; ; pages++) {
        if (pages > seeded.a.ids.length + seeded.b.ids.length + 1) {
          report("pagination", `reading as ${id} never runs out of pages`);
          break;
        }
        const page = await read.read(db, scope, { cursor, limit: 1 });
        rows += page.rows.length;
        const leaked = [...findForeign(page.rows, foreign), ...findForeign(decodeCursor(page.nextCursor), foreign)];
        if (leaked.length > 0) report("row-leak", `reading as ${id}, page ${pages + 1} holds data of ${other.id}: ${leaked.join(", ")}`);
        if (page.total !== own.total) report("total-leak", `reading as ${id} reports total ${page.total}, expected ${own.total}`);
        if (page.nextCursor === null) break;
        firstCursor ??= page.nextCursor;
        cursor = page.nextCursor;
      }
      if (rows !== own.total) report("row-count", `reading as ${id} pages through ${rows} rows, expected ${own.total}`);
      if (firstCursor === undefined) {
        report("pagination", `reading as ${id} with limit 1 returned no cursor for ${own.total} rows`);
        continue;
      }
      // Replaying this client's cursor as the other client must behave like an invalid cursor.
      const otherScope: ClientScope = { kind: "client", clientId: other.id };
      const replayed = await outcome(() => read.read(db, otherScope, { cursor: firstCursor, limit: 1 }));
      const invalid = await outcome(() => read.read(db, otherScope, { cursor: invalidCursor, limit: 1 }));
      if (replayed !== invalid) {
        report("cursor-crossing", `${other.id} accepts the cursor of ${id}: ${replayed} instead of ${invalid}`);
      }
    }
  }
  return violations;
}

/** Result or error kind of a read, comparable as a string. */
async function outcome(run: () => Promise<ReadPage>): Promise<string> {
  try {
    return `result ${JSON.stringify(await run())}`;
  } catch (error) {
    return `error ${error instanceof Error ? error.name : typeof error}`;
  }
}

/** Best effort: opaque cursors are often base64url JSON, which can carry ids. */
function decodeCursor(cursor: string | null): unknown {
  if (cursor === null) return null;
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return cursor;
  }
}

const idKey = /^(id|.*Id|.*_id)$/;

/**
 * Foreign ids and markers anywhere in a value. Ids match whole values: strings
 * anywhere, numbers only under id-like keys (a count of 3 is not row 3).
 * Markers and the other client's id match inside any string.
 */
function findForeign(value: unknown, foreign: { ids: readonly (string | number)[]; markers: readonly string[] }): string[] {
  const found = new Set<string>();
  const visit = (node: unknown, key: string | undefined) => {
    if (typeof node === "string") {
      if (foreign.ids.some((id) => String(id) === node)) found.add(node);
      for (const marker of foreign.markers) if (node.includes(marker)) found.add(marker);
    } else if (typeof node === "number" || typeof node === "bigint") {
      if (key !== undefined && idKey.test(key) && foreign.ids.some((id) => String(id) === String(node))) found.add(String(node));
    } else if (Array.isArray(node)) {
      for (const item of node) visit(item, key);
    } else if (node !== null && typeof node === "object") {
      for (const [child, item] of Object.entries(node)) visit(item, child);
    }
  };
  visit(value, undefined);
  return [...found];
}