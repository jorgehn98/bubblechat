import postgres from "postgres";
import { afterAll, describe, expect, inject, it } from "vitest";

// Smoke test for the integration harness itself: the per-run database exists
// and offers the extensions the stage relies on (pgvector and pg_trgm, decision 0004).
const sql = postgres(inject("testDatabaseUrl"), { max: 1, onnotice: () => {} });

afterAll(() => sql.end({ timeout: 5 }));

describe("integration database", () => {
  it("is the fresh database created for this run", async () => {
    const [row] = await sql<{ db: string }[]>`select current_database() as db`;
    expect(row?.db).toMatch(/^bubblechat_test_[0-9a-f]{12}$/);
  });

  it("offers pgvector and pg_trgm", async () => {
    const rows = await sql<{ name: string }[]>`
      select name from pg_available_extensions where name in ('vector', 'pg_trgm') order by name`;
    expect(rows.map((row) => row.name)).toEqual(["pg_trgm", "vector"]);
  });
});