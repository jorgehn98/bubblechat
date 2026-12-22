import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { safeErrorCode } from "./errors";
import { openDrizzle } from "./query-errors";

// Session-level advisory lock key shared by every BubbleChat process ("BCMG").
// Any fixed value works as long as nothing else in the database uses it.
export const MIGRATION_LOCK_KEY = 0x42_43_4d_47;

// Long enough for another instance to finish any migration we ship; past it the
// lock is most likely held by a stuck session and starting would only hide that.
const MIGRATION_LOCK_TIMEOUT_MS = 5 * 60_000;

// While a migration waits for a table, every later query on that table, and on those it already changed, queues
// behind it, so the version still serving would stop until the other session ends. Each wait is short instead: the
// attempt rolls back whole, the queued queries run and it is tried again after a pause.
const TABLE_LOCK_TIMEOUT_MS = 3_000;
// Below the 120 s healthcheck timeout of docs/guides/railway.md, with room for the last attempt and the worker's first beat.
const TABLE_LOCK_DEADLINE_MS = 90_000;
const LOCK_NOT_AVAILABLE = "55P03";

export class MigrationLockTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Timed out after ${timeoutMs} ms waiting for the migration lock`);
    this.name = "MigrationLockTimeoutError";
  }
}

/** Another session (a `pg_dump`, a forgotten transaction) kept a table the migration changes locked. */
export class MigrationBlockedError extends Error {
  constructor(deadlineMs: number, options?: ErrorOptions) {
    super(
      `Migrations not applied: another database session kept a table locked for ${Math.round(deadlineMs / 1000)} s. ` +
        "Wait for any running pg_dump or long transaction to finish, then start again",
      options,
    );
    this.name = "MigrationBlockedError";
  }
}

/** Applies what is pending, in one transaction, retrying while another session holds a table it needs. */
async function migrateBetweenLocks(client: postgres.Sql, migrationsFolder: string, tableLockTimeoutMs: number, deadlineMs: number): Promise<void> {
  await client`select set_config('lock_timeout', ${`${tableLockTimeoutMs}ms`}, false)`;
  const db = openDrizzle(client);
  const deadline = Date.now() + deadlineMs;
  let delayMs = 1_000;
  for (;;) {
    try {
      return await migrate(db, { migrationsFolder });
    } catch (error) {
      if (safeErrorCode(error) !== LOCK_NOT_AVAILABLE) throw error;
      if (Date.now() + delayMs >= deadline) throw new MigrationBlockedError(deadlineMs, { cause: error });
    }
    console.warn("Migrations are waiting for a table that another database session has locked.");
    await sleep(delayMs);
    delayMs = Math.min(delayMs * 2, 10_000);
  }
}

/**
 * Applies pending migrations from `drizzle/` under the working directory.
 * Several processes may start at once (replicas, a rolling deploy), so each
 * takes the advisory lock in turn and the later ones find nothing left to
 * apply. The wait is bounded so a stuck lock fails the start instead of
 * hanging it, and so is the wait for a table another session keeps locked.
 */
export async function runMigrations(
  url: string,
  {
    migrationsFolder = path.join(process.cwd(), "drizzle"),
    lockTimeoutMs = MIGRATION_LOCK_TIMEOUT_MS,
    tableLockTimeoutMs = TABLE_LOCK_TIMEOUT_MS,
    tableLockDeadlineMs = TABLE_LOCK_DEADLINE_MS,
  }: { migrationsFolder?: string; lockTimeoutMs?: number; tableLockTimeoutMs?: number; tableLockDeadlineMs?: number } = {},
): Promise<void> {
  // One connection, so the lock, the migrator's transaction and the unlock share a session.
  const client = postgres(url, { max: 1, connect_timeout: 10, onnotice: () => {} });
  try {
    const deadline = Date.now() + lockTimeoutMs;
    let delayMs = 100;
    for (;;) {
      const [row] = await client<{ locked: boolean }[]>`select pg_try_advisory_lock(${MIGRATION_LOCK_KEY}) as locked`;
      if (row?.locked) break;
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) throw new MigrationLockTimeoutError(lockTimeoutMs);
      await sleep(Math.min(delayMs, remainingMs));
      delayMs = Math.min(delayMs * 2, 2_000);
    }
    try {
      await migrateBetweenLocks(client, migrationsFolder, tableLockTimeoutMs, tableLockDeadlineMs);
    } finally {
      await client`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`;
    }
  } finally {
    await client.end({ timeout: 5 });
  }
}