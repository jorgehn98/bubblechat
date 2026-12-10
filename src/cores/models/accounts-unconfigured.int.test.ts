import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";
import type { Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import { clientAccount, MissingApiKeyError, provisionAccount, provisionClientAccount } from "./index";
import { transportFor } from "./internal/transport";
import { mdlClientAccounts } from "./schema";

// An instance with neither an instance key nor a management key: the environment is read once, so this lives in its own file.
for (const name of ["OPENROUTER_API_KEY", "OPENROUTER_MANAGEMENT_KEY", "OPENROUTER_BASE_URL"]) delete process.env[name];

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await closeDb();
  await db.$client.end({ timeout: 5 });
});

describe("without a management key", () => {
  it("provisions nothing: no row, no job, and the client keeps the instance key", async () => {
    expect(await provisionClientAccount(admin, { clientId: "cli_unconf_1", clientName: "Acme" })).toEqual({ queued: false });
    expect(await db.select().from(mdlClientAccounts).where(eq(mdlClientAccounts.clientId, "cli_unconf_1"))).toEqual([]);
    expect(await clientAccount(admin, "cli_unconf_1")).toMatchObject({ source: "instance", status: null, managementAvailable: false });
  });

  it("fails a pending account the job finds, with management_key_missing and no retry", async () => {
    await db.insert(mdlClientAccounts).values({ clientId: "cli_unconf_2", source: "managed", status: "pending", workspaceSlug: "bc-unconf" });
    await provisionAccount({ clientId: "cli_unconf_2" }, { retryCount: 0, retryLimit: 5 });
    expect((await db.select().from(mdlClientAccounts).where(eq(mdlClientAccounts.clientId, "cli_unconf_2")))[0]).toMatchObject({ status: "failed", lastErrorCode: "management_key_missing" });
    const events = (await listEvents({ clientId: "cli_unconf_2", limit: 5 }, db)).items;
    expect(events.map((event) => [event.code, event.data])).toEqual([["models.account_provision_failed", { code: "management_key_missing" }]]);
  });

  it("has no key for a client without account either: MissingApiKeyError", async () => {
    await expect(transportFor("cli_unconf_3", db)).rejects.toBeInstanceOf(MissingApiKeyError);
    expect([...(await db.execute(sql`select 1 from mdl_calls where client_id = 'cli_unconf_3'`))]).toEqual([]);
  });
});
