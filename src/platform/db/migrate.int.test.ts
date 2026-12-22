import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { MIGRATION_LOCK_KEY, MigrationBlockedError, MigrationLockTimeoutError, runMigrations } from "./migrate";

// A scratch database next to the run's database, so this test always starts
// from an empty schema whatever other test files migrated before it.
const runUrl = inject("testDatabaseUrl");
const admin = postgres(runUrl, { max: 1, onnotice: () => {} });
const scratchName = `${new URL(runUrl).pathname.slice(1)}_mig`;
const scratchUrl = Object.assign(new URL(runUrl), { pathname: `/${scratchName}` }).toString();
const scratch = postgres(scratchUrl, { max: 1, onnotice: () => {} });

const journal = JSON.parse(readFileSync(path.join(process.cwd(), "drizzle/meta/_journal.json"), "utf8")) as {
  entries: { tag: string; when: number }[];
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

/** Holds what a running pg_dump holds on the second table until `release` is called. */
async function holdSecondTable(): Promise<{ release: () => Promise<void> }> {
  const holder = await scratch.reserve();
  await holder`begin`;
  await holder`lock table lock_probe_second in access share mode`;
  return {
    release: async () => {
      await holder`commit`;
      holder.release();
    },
  };
}

describe("runMigrations while another session keeps a table locked", () => {
  // Like a pending release's migration: it locks one table and then needs another that a long read holds.
  let migrationsFolder: string;
  const reader = postgres(scratchUrl, { max: 1, onnotice: () => {} });

  beforeAll(async () => {
    await scratch`create table lock_probe_first (id int)`;
    await scratch`create table lock_probe_second (id int)`;
    migrationsFolder = mkdtempSync(path.join(tmpdir(), "bubblechat-migrations-"));
    mkdirSync(path.join(migrationsFolder, "meta"));
    writeFileSync(
      path.join(migrationsFolder, "0000_probe.sql"),
      "alter table lock_probe_first add column added int;\n--> statement-breakpoint\nalter table lock_probe_second add column added int;",
    );
    const when = Math.max(...journal.entries.map((entry) => entry.when)) + 1;
    writeFileSync(
      path.join(migrationsFolder, "meta/_journal.json"),
      JSON.stringify({ version: "7", dialect: "postgresql", entries: [{ idx: 0, version: "7", when, tag: "0000_probe", breakpoints: true }] }),
    );
  });

  afterAll(async () => {
    await reader.end({ timeout: 5 });
    rmSync(migrationsFolder, { recursive: true, force: true });
  });

  async function addedColumns(): Promise<string[]> {
    const rows = await reader<{ name: string }[]>`
      select table_name as name from information_schema.columns
      where table_name like 'lock_probe_%' and column_name = 'added' order by table_name`;
    return rows.map((row) => row.name);
  }

  it("gives up after the deadline, leaving the schema as it was and the migration lock free", async () => {
    const held = await holdSecondTable();
    let releasing: Promise<void> | undefined;
    // Only so that a migration that never gives up fails this test instead of hanging it.
    const safety = setTimeout(() => (releasing = held.release()), 5_000);
    try {
      await expect(
        runMigrations(scratchUrl, { migrationsFolder, tableLockTimeoutMs: 200, tableLockDeadlineMs: 500 }),
      ).rejects.toThrow(MigrationBlockedError);
      expect(await addedColumns()).toEqual([]);
      const [row] = await reader<{ locked: boolean }[]>`select pg_try_advisory_lock(${MIGRATION_LOCK_KEY}) as locked`;
      expect(row?.locked).toBe(true);
      await reader`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`;
    } finally {
      clearTimeout(safety);
      await (releasing ?? held.release());
    }
  });

  it("lets other queries through while it waits, and finishes once the table is free", async () => {
    const held = await holdSecondTable();
    const migration = runMigrations(scratchUrl, { migrationsFolder, tableLockTimeoutMs: 500, tableLockDeadlineMs: 30_000 });
    migration.catch(() => {});
    let answered: boolean;
    try {
      // The migration has the first table and is queued for the second.
      await vi.waitFor(
        async () => {
          const waiting = await reader`
            select 1 from pg_locks where relation = 'lock_probe_second'::regclass and mode = 'AccessExclusiveLock' and not granted`;
          expect(waiting).toHaveLength(1);
        },
        { timeout: 5_000, interval: 20 },
      );
      answered = await Promise.race([reader`select count(*) from lock_probe_first`.then(() => true), sleep(5_000, false)]);
    } finally {
      await held.release();
    }
    expect(answered).toBe(true);
    await migration;
    expect(await addedColumns()).toEqual(["lock_probe_first", "lock_probe_second"]);
  });
});
