import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

// Session-level advisory lock key shared by every BubbleChat process ("BCMG").
// Any fixed value works as long as nothing else in the database uses it.
export const MIGRATION_LOCK_KEY = 0x42_43_4d_47;

// Long enough for another instance to finish any migration we ship; past it the
// lock is most likely held by a stuck session and starting would only hide that.
const MIGRATION_LOCK_TIMEOUT_MS = 5 * 60_000;

export class MigrationLockTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Timed out after ${timeoutMs} ms waiting for the migration lock`);
    this.name = "MigrationLockTimeoutError";
  }
}

/**
 * Applies pending migrations from `drizzle/` under the working directory.
 * Several processes may start at once (replicas, a rolling deploy), so each
 * takes the advisory lock in turn and the later ones find nothing left to
 * apply. The wait is bounded so a stuck lock fails the start instead of
 * hanging it.
 */
export async function runMigrations(
  url: string,
  {
    migrationsFolder = path.join(process.cwd(), "drizzle"),
    lockTimeoutMs = MIGRATION_LOCK_TIMEOUT_MS,
  }: { migrationsFolder?: string; lockTimeoutMs?: number } = {},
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
      await migrate(drizzle({ client }), { migrationsFolder });
    } finally {
      await client`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`;
    }
  } finally {
    await client.end({ timeout: 5 });
  }
}