import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { MIGRATION_LOCK_KEY, MigrationBlockedError, MigrationLockTimeoutError, MigrationSessionLostError, runMigrations } from "./migrate";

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
  let released: Promise<void> | undefined;
  const release = () => {
    clearTimeout(safety);
    return (released ??= holder`commit`.then(() => holder.release()));
  };
  // Only so that a migration that never gives up fails its test instead of hanging it.
  const safety = setTimeout(release, 8_000);
  return { release };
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
    writeJournal("0000_probe");
  });

  /** Lists the folder's migrations, all newer than the real ones. */
  function writeJournal(...tags: string[]): void {
    const last = Math.max(...journal.entries.map((entry) => entry.when));
    const entries = tags.map((tag, idx) => ({ idx, version: "7", when: last + 1 + idx, tag, breakpoints: true }));
    writeFileSync(path.join(migrationsFolder, "meta/_journal.json"), JSON.stringify({ version: "7", dialect: "postgresql", entries }));
  }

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
    try {
      await expect(
        runMigrations(scratchUrl, { migrationsFolder, tableLockTimeoutMs: 200, tableLockDeadlineMs: 500 }),
      ).rejects.toThrow(MigrationBlockedError);
      expect(await addedColumns()).toEqual([]);
      const [row] = await reader<{ locked: boolean }[]>`select pg_try_advisory_lock(${MIGRATION_LOCK_KEY}) as locked`;
      expect(row?.locked).toBe(true);
      await reader`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`;
    } finally {
      await held.release();
    }
  });

  it("keeps its session, and so the migration lock, through the pauses even if the URL closes idle connections", async () => {
    const held = await holdSecondTable();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const migration = runMigrations(`${scratchUrl}?idle_timeout=1`, { migrationsFolder, tableLockTimeoutMs: 200, tableLockDeadlineMs: 5_000 });
      migration.catch(() => {});
      // The second pause lasts 2 s, longer than the URL's idle timeout.
      await vi.waitFor(() => expect(warned).toHaveBeenCalledTimes(2), { timeout: 5_000, interval: 20 });
      await sleep(1_500);
      const [row] = await reader<{ locked: boolean }[]>`select pg_try_advisory_lock(${MIGRATION_LOCK_KEY}) as locked`;
      if (row?.locked) await reader`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`;
      expect(row?.locked).toBe(false);
      await expect(migration).rejects.toThrow(MigrationBlockedError);
    } finally {
      warned.mockRestore();
      await held.release();
    }
  });

  it("stops instead of retrying without the migration lock when its session is lost", async () => {
    const held = await holdSecondTable();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const migration = runMigrations(scratchUrl, { migrationsFolder, tableLockTimeoutMs: 200, tableLockDeadlineMs: 5_000 });
      migration.catch(() => {});
      await vi.waitFor(() => expect(warned).toHaveBeenCalledTimes(1), { timeout: 5_000, interval: 20 });
      const ended = await reader`
        select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and granted
          and database = (select oid from pg_database where datname = current_database())`;
      expect(ended).toHaveLength(1);
      await expect(migration).rejects.toThrow(MigrationSessionLostError);
      expect(await addedColumns()).toEqual([]);
    } finally {
      warned.mockRestore();
      await held.release();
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

  it("tries again when Postgres cancels it to break a deadlock with the version still serving", async () => {
    writeFileSync(
      path.join(migrationsFolder, "0001_probe.sql"),
      "alter table lock_probe_first drop column added;\n--> statement-breakpoint\nalter table lock_probe_second drop column added;",
    );
    writeJournal("0000_probe", "0001_probe");
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const other = await scratch.reserve();
    try {
      await other`begin`;
      await other`lock table lock_probe_second in access share mode`;
      const migration = runMigrations(scratchUrl, { migrationsFolder });
      migration.catch(() => {});
      await vi.waitFor(
        async () => {
          const waiting = await reader`
            select 1 from pg_locks where relation = 'lock_probe_second'::regclass and mode = 'AccessExclusiveLock' and not granted`;
          expect(waiting).toHaveLength(1);
        },
        { timeout: 5_000, interval: 20 },
      );
      // Closes the cycle. The migration has waited longer, so it is the one Postgres cancels.
      await other`lock table lock_probe_first in access share mode`;
      await other`commit`;
      await migration;
      expect(warned).toHaveBeenCalledTimes(1);
      expect(await addedColumns()).toEqual([]);
    } finally {
      warned.mockRestore();
      await other`rollback`;
      other.release();
    }
  });
});
