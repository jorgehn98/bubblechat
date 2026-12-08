import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { getEnv } from "@/platform/config/env";

export type Db = PostgresJsDatabase & { $client: postgres.Sql };

/** A database handle on its own connection pool. Tests use it to point at their per-run database. */
export function createDb(url: string, options: { max?: number } = {}): Db {
  const client = postgres(url, { max: options.max ?? 10, connect_timeout: 10, onnotice: () => {} });
  return drizzle({ client });
}

let shared: Db | undefined;

/** The process-wide database handle, created on first use from DATABASE_URL. */
export function getDb(): Db {
  shared ??= createDb(getEnv().DATABASE_URL);
  return shared;
}

/** Closes the process-wide pool, if it was opened. */
export async function closeDb(): Promise<void> {
  const current = shared;
  shared = undefined;
  await current?.$client.end({ timeout: 5 });
}

/** True when the database answers a trivial query. */
export async function ping(db: Db = getDb()): Promise<boolean> {
  try {
    await db.execute(sql`select 1`);
    return true;
  } catch (error) {
    console.error("Database ping failed:", (error as Error).message);
    return false;
  }
}