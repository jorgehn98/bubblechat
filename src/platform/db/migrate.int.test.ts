import { readFileSync } from "node:fs";
import path from "node:path";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { MIGRATION_LOCK_KEY, MigrationLockTimeoutError, runMigrations } from "./migrate";

// A scratch database next to the run's database, so this test always starts
// from an empty schema whatever other test files migrated before it.
const runUrl = inject("testDatabaseUrl");
const admin = postgres(runUrl, { max: 1, onnotice: () => {} });
const scratchName = `${new URL(runUrl).pathname.slice(1)}_mig`;
const scratchUrl = Object.assign(new URL(runUrl), { pathname: `/${scratchName}` }).toString();
const scratch = postgres(scratchUrl, { max: 1, onnotice: () => {} });

const journal = JSON.parse(readFileSync(path.join(process.cwd(), "drizzle/meta/_journal.json"), "utf8")) as {
  entries: { tag: string }[];
};

beforeAll(async () => {
  await admin.unsafe(`create database "${scratchName}"`);
});

afterAll(async () => {
  await scratch.end({ timeout: 5 });
  await admin.unsafe(`drop database if exists "${scratchName}" with (force)`);
  await admin.end({ timeout: 5 });
});

describe("runMigrations", () => {
  it("applies each migration exactly once when two processes start together", async () => {
    await Promise.all([runMigrations(scratchUrl), runMigrations(scratchUrl)]);

    const applied = await scratch<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`;
    expect(journal.entries.length).toBeGreaterThanOrEqual(2);
    expect(applied[0]?.n).toBe(journal.entries.length);

    const tables = await scratch<{ name: string }[]>`
      select table_name as name from information_schema.tables
      where table_schema = 'public' and table_name like 'plt\\_%' order by table_name`;
    expect(tables.map((table) => table.name)).toEqual(["plt_audit_log", "plt_events", "plt_worker_heartbeat"]);

    const extensions = await scratch<{ name: string }[]>`
      select extname as name from pg_extension where extname in ('vector', 'pg_trgm') order by extname`;
    expect(extensions.map((extension) => extension.name)).toEqual(["pg_trgm", "vector"]);
  });

  it("does nothing on an up-to-date database", async () => {
    await runMigrations(scratchUrl);
    const applied = await scratch<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`;
    expect(applied[0]?.n).toBe(journal.entries.length);
  });

  it("gives up after the deadline while another session holds the lock", async () => {
    await scratch`select pg_advisory_lock(${MIGRATION_LOCK_KEY})`;
    try {
      const started = Date.now();
      await expect(runMigrations(scratchUrl, { lockTimeoutMs: 400 })).rejects.toThrow(MigrationLockTimeoutError);
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      await scratch`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`;
    }
  });

  it("releases the lock so a later process can migrate", async () => {
    const held = await scratch<{ n: number }[]>`
      select count(*)::int as n from pg_locks where locktype = 'advisory' and database =
        (select oid from pg_database where datname = current_database())`;
    expect(held[0]?.n).toBe(0);
  });
});