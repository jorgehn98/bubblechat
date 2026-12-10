import { afterEach, describe, expect, it, vi } from "vitest";

import { closeDb, createDb, getDb } from "./client";

// The pool size comes from DATABASE_POOL_MAX; postgres.js connects lazily, so no database is needed to read it.
vi.mock("@/platform/config/env", () => ({
  getEnv: () => ({ DATABASE_URL: "postgres://user:secret@127.0.0.1:1/none", DATABASE_POOL_MAX: 37 }),
}));

afterEach(() => closeDb());

describe("the app's connection pool", () => {
  it("has the size DATABASE_POOL_MAX says", () => {
    expect(getDb().$client.options.max).toBe(37);
  });

  it("keeps 10 connections for a pool that is asked for no size, like the tests'", async () => {
    const db = createDb("postgres://user:secret@127.0.0.1:1/none");
    expect(db.$client.options.max).toBe(10);
    await db.$client.end({ timeout: 1 });
  });
});
