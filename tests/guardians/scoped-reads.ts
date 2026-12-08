import { randomUUID } from "node:crypto";

import type { Sql } from "postgres";

import type { Violation } from "./project";

/**
 * Guardian 5: a client-scoped read never returns another client's data, not
 * even in totals. Each core with client-scoped reads registers a case here
 * (none today); the harness seeds two clients and reads as each of them.
 */
export interface ClientScope {
  readonly kind: "client";
  readonly clientId: string;
}

export interface SeededClient {
  /** Unique ids (uuids) of the rows seeded for this client; none may appear in the other client's read. */
  readonly ids: readonly string[];
  /** Total the client's own read must report. */
  readonly total: number;
}

export interface ScopedRead {
  name: string;
  /** Seeds rows for both clients and returns what each must see. */
  seed(db: Sql, clientA: string, clientB: string): Promise<{ a: SeededClient; b: SeededClient }>;
  /** Runs the read as the client in `scope`; adapt the core's read model to rows and total. */
  read(db: Sql, scope: ClientScope): Promise<{ rows: readonly unknown[]; total: number }>;
}

export const scopedReads: ScopedRead[] = [];

export async function checkScopedReads(db: Sql, reads: readonly ScopedRead[]): Promise<Violation[]> {
  const violations: Violation[] = [];
  const report = (read: ScopedRead, reason: string, message: string) =>
    violations.push({ guardian: "scoped-reads", key: `${read.name} [${reason}]`, message: `${read.name}: ${message}` });

  for (const read of reads) {
    const clientA = randomUUID();
    const clientB = randomUUID();
    const seeded = await read.seed(db, clientA, clientB);
    if (seeded.a.ids.length === 0 || seeded.b.ids.length === 0) {
      report(read, "empty-seed", "the seed must create rows for both clients, or the check proves nothing");
      continue;
    }
    const pairs = [
      { self: clientA, own: seeded.a, other: clientB, foreign: seeded.b },
      { self: clientB, own: seeded.b, other: clientA, foreign: seeded.a },
    ];
    for (const { self, own, other, foreign } of pairs) {
      const result = await read.read(db, { kind: "client", clientId: self });
      // Serialized, so ids leaking through cursors, nested objects or messages count too.
      const text = JSON.stringify(result);
      const leaked = [other, ...foreign.ids].filter((id) => text.includes(id));
      if (leaked.length > 0) report(read, "row-leak", `reading as ${self} returns data of ${other}: ${leaked.join(", ")}`);
      if (result.total !== own.total) {
        report(read, "total-leak", `reading as ${self} reports total ${result.total}, expected ${own.total}`);
      }
    }
  }
  return violations;
}