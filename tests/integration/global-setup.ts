import { randomBytes } from "node:crypto";

import postgres from "postgres";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** URL of the database created for this test run; read it with inject("testDatabaseUrl"). */
    testDatabaseUrl: string;
  }
}

/**
 * Creates a fresh database for this run and drops it afterwards. Several
 * worktrees share one local Postgres, so each run gets its own database and
 * never sees another run's tables.
 */
export default async function setup(project: TestProject) {
  const serverUrl = process.env.TEST_DATABASE_URL;
  if (!serverUrl) throw new Error("TEST_DATABASE_URL is not set");

  // Generated from hex only, so it is safe to splice into DDL (identifiers
  // cannot be bound as query parameters).
  const database = `bubblechat_test_${randomBytes(6).toString("hex")}`;
  const host = new URL(serverUrl).host;
  const sql = postgres(serverUrl, { max: 1, connect_timeout: 5, onnotice: () => {} });

  try {
    await sql`select 1`;
  } catch (error) {
    await sql.end({ timeout: 1 });
    throw new Error(
      `Cannot reach the test Postgres at ${host}. Start it with "pnpm db:up" or set TEST_DATABASE_URL. ` +
        `Cause: ${(error as Error).message}`,
      { cause: error },
    );
  }

  try {
    await sql.unsafe(`create database "${database}"`);
  } catch (error) {
    await sql.end({ timeout: 1 });
    throw new Error(`Cannot create the test database on ${host}: ${(error as Error).message}`, { cause: error });
  }

  const runUrl = new URL(serverUrl);
  runUrl.pathname = `/${database}`;
  project.provide("testDatabaseUrl", runUrl.toString());

  return async () => {
    try {
      await sql.unsafe(`drop database if exists "${database}" with (force)`);
    } finally {
      await sql.end({ timeout: 5 });
    }
  };
}