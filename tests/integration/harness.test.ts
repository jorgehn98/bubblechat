import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

// Smoke test for the integration harness itself: the test database is reachable
// and offers the extensions the stage relies on (pgvector and pg_trgm, decision 0004).
const sql = postgres(process.env.TEST_DATABASE_URL ?? "", { max: 1, onnotice: () => {} });

afterAll(() => sql.end({ timeout: 5 }));

describe("integration database", () => {
  it("offers pgvector and pg_trgm", async () => {
    const rows = await sql<{ name: string }[]>`
      select name from pg_available_extensions where name in ('vector', 'pg_trgm') order by name`;
    expect(rows.map((row) => row.name)).toEqual(["pg_trgm", "vector"]);
  });
});