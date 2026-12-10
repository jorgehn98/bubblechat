import { sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { PostgresJsQueryResultHKT } from "drizzle-orm/postgres-js/session";
import postgres from "postgres";

import { getEnv } from "@/platform/config/env";

import { withinHealthDeadline } from "./deadline";
import { safeErrorCode } from "./errors";
import { openDrizzle } from "./query-errors";

export type Db = PostgresJsDatabase & { $client: postgres.Sql };

/**
 * The database or a transaction opened on it. Writes that belong to a command
 * (audit entries, events) take one, so they commit or roll back with it.
 */
export type Executor = PgDatabase<PostgresJsQueryResultHKT>;

/** A database handle on its own connection pool. Tests use it to point at their per-run database. */
export function createDb(url: string, options: { max?: number } = {}): Db {
  const client = postgres(url, { max: options.max ?? 10, connect_timeout: 10, onnotice: () => {} });
  return openDrizzle(client);
}

let shared: Db | undefined;

/** The process-wide database handle, created on first use from DATABASE_URL. */
export function getDb(): Db {
  const env = getEnv();
  shared ??= createDb(env.DATABASE_URL, { max: env.DATABASE_POOL_MAX });
  return shared;
}

/** Closes the process-wide pool, if it was opened. */
export async function closeDb(): Promise<void> {
  const current = shared;
  shared = undefined;
  await current?.$client.end({ timeout: 5 });
}

/** True when the database answers a trivial query within the health deadline. */
export async function ping(db: Executor = getDb()): Promise<boolean> {
  try {
    await withinHealthDeadline(db.execute(sql`select 1`));
    return true;
  } catch (error) {
    console.error(`Database ping failed: ${safeErrorCode(error)}`);
    return false;
  }
}