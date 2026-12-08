import path from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

// Session-level advisory lock key shared by every BubbleChat process ("BCMG").
// Any fixed value works as long as nothing else in the database uses it.
const MIGRATION_LOCK_KEY = 0x42_43_4d_47;

/**
 * Applies pending migrations from `drizzle/` under the working directory.
 * Several processes may start at once (replicas, a rolling deploy), so each
 * waits for the advisory lock and the later ones find nothing left to apply.
 */
export async function runMigrations(
  url: string,
  migrationsFolder: string = path.join(process.cwd(), "drizzle"),
): Promise<void> {
  // One connection, so the lock, the migrator's transaction and the unlock share a session.
  const client = postgres(url, { max: 1, connect_timeout: 10, onnotice: () => {} });
  try {
    await client`select pg_advisory_lock(${MIGRATION_LOCK_KEY})`;
    try {
      await migrate(drizzle({ client }), { migrationsFolder });
    } finally {
      await client`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`;
    }
  } finally {
    await client.end({ timeout: 5 });
  }
}