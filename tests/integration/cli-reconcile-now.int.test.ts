import { randomUUID } from "node:crypto";

import { asc, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { run } from "@/cli/commands/reconcile-now";
import { startFakeEcb, type FakeEcb } from "@/cores/billing/internal/test-kit";
import { connectRailway } from "@/cores/infra";
import { startFakeRailway, type FakeRailway } from "@/cores/infra/internal/test-kit";
import { startFakeManagement, type FakeManagement } from "@/cores/models/internal/test-kit";
import { keyAad } from "@/cores/models/internal/transport";
import { mdlClientAccounts, mdlReconciledDays } from "@/cores/models/schema";
import { encrypt } from "@/platform/crypto";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const MANAGEMENT_KEY = "sk-or-v1-management-secret-0123456789abcdef";

const dayAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
/** The last weekday before today: the ECB publishes no rate on a Saturday or Sunday, and one dated then is refused. */
const lastWeekdayAgo = (): string => {
  let days = 1;
  while ([0, 6].includes(new Date(Date.now() - days * 86_400_000).getUTCDay())) days++;
  return dayAgo(days);
};

let openrouter: FakeManagement;
let railway: FakeRailway;
let ecb: FakeEcb;
let out = "";
let err = "";

beforeAll(async () => {
  [openrouter, railway, ecb] = await Promise.all([startFakeManagement(), startFakeRailway(), startFakeEcb()]);
  // Before the first getEnv(), which caches the configuration. Nothing here reaches a real service.
  Object.assign(process.env, { OPENROUTER_MANAGEMENT_KEY: MANAGEMENT_KEY, OPENROUTER_BASE_URL: openrouter.baseURL, RAILWAY_API_URL: railway.url, ECB_API_URL: ecb.url });
  await runMigrations(url);
});
afterAll(async () => {
  await Promise.all([openrouter.close(), railway.close(), ecb.close()]);
  await closeDb();
});

beforeEach(async () => {
  openrouter.reset();
  openrouter.managementKey = MANAGEMENT_KEY;
  railway.reset();
  ecb.reply(null);
  ecb.rates.clear();
  ecb.requests.length = 0;
  const db = getDb();
  // The command covers every account of the database: only this test's may be there.
  await db.execute(sql`truncate mdl_client_accounts, mdl_reconciled_days, mdl_daily_actuals, inf_client_links, inf_usage_daily, inf_projects, inf_connection, bil_fx_rates`);
  out = "";
  err = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out += String(chunk)), true));
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation((...args) => void (err += `${args.join(" ")}\n`));
});
afterEach(() => vi.restoreAllMocks());

async function account(status: "ready" | "disabled" | "pending" = "ready") {
  const clientId = randomUUID();
  const key = `sk-or-v1-client-secret-${randomUUID()}`;
  await getDb()
    .insert(mdlClientAccounts)
    .values({
      clientId,
      source: "managed",
      status,
      keyEnc: encrypt(key, keyAad(clientId)),
      keyHash: `hash_${clientId}`,
      keySetAt: new Date("2025-01-01T10:00:00Z"),
      disabledAt: status === "disabled" ? new Date() : null,
    });
  return clientId;
}

const days = async () =>
  (await getDb().select({ clientId: mdlReconciledDays.clientId, day: mdlReconciledDays.day, status: mdlReconciledDays.status }).from(mdlReconciledDays).orderBy(asc(mdlReconciledDays.clientId), asc(mdlReconciledDays.day))).map(
    (row) => `${row.clientId} ${row.day} ${row.status}`,
  );

async function connect() {
  railway.projects.push({ id: "proj-a", name: "Shop A", services: [{ id: "svc-a", name: "web" }] });
  await connectRailway(admin, { token: railway.token, workspaceId: "ws-cli" });
  railway.requests.length = 0;
}

describe("reconcile-now", () => {
  it("reconciles yesterday and the day before of every account, then Railway, then the ECB", async () => {
    const [ready, disabled] = [await account(), await account("disabled")];
    await account("pending");
    await connect();
    ecb.rates.set(lastWeekdayAgo(), "1.1000");

    expect(await run([])).toBe(0);

    expect(await days()).toEqual([ready, disabled].toSorted().flatMap((id) => [`${id} ${dayAgo(2)} ok`, `${id} ${dayAgo(1)} ok`]));
    const summaries = out.trimEnd().split("\n");
    expect(summaries).toHaveLength(3);
    expect(summaries[0]).toBe(`openrouter: clients=2 days=${dayAgo(1)},${dayAgo(2)} ok=4 skipped=0 failed=0`);
    expect(summaries[1]).toMatch(/^railway: days=[1-9]\d*$/);
    expect(summaries[2]).toBe("ecb: inserted=1");
    expect(out + err).not.toMatch(/sk-or|rw-|http/);
  });

  it("reconciles only the client and the day asked for, and says why one is skipped", async () => {
    const wanted = await account();
    await account();

    expect(await run(["--client", wanted.toUpperCase(), "--day", dayAgo(5)])).toBe(0);
    expect(await days()).toEqual([`${wanted} ${dayAgo(5)} ok`]);

    out = "";
    const unknown = randomUUID();
    expect(await run(["--client", unknown])).toBe(0);
    expect(out).toContain(`openrouter: client=${unknown} day=${dayAgo(1)} skipped code=no_account`);
    // Without a Railway connection there is nothing to ask for.
    expect(out).toContain("railway: days=0");
    expect(railway.requests).toEqual([]);
  });

  it("exits 1 when OpenRouter fails, and still runs the other two steps", async () => {
    const clientId = await account();
    openrouter.answer("GET /activity", { status: 500 });

    expect(await run(["--day", dayAgo(3)])).toBe(1);
    expect(err).toContain(`openrouter: client=${clientId} day=${dayAgo(3)} failed code=`);
    expect(out).toContain("ok=0 skipped=0 failed=1");
    expect(out).toContain("railway: days=0");
    expect(out).toContain("ecb: inserted=0");
  });

  it("exits 1 when Railway or the ECB fail", async () => {
    await connect();
    railway.answer({ status: 500, body: "secret body" });
    expect(await run([])).toBe(1);
    expect(err).toMatch(/^railway: days=0 failed code=\w+$/m);
    expect(out).not.toContain("failed code");
    expect(out).toContain("ecb: inserted=0");

    out = "";
    railway.reset();
    await getDb().execute(sql`delete from inf_connection`);
    ecb.reply(() => ({ status: 503, body: "secret body" }));
    expect(await run([])).toBe(1);
    expect(err).toContain("ecb: failed code=http_503");
    expect(out).not.toContain("ecb:");
    expect(out + err).not.toContain("secret body");
  });

  it("exits 2 on a day or a client it cannot take, before asking anyone", async () => {
    await account();
    for (const argv of [["--day", dayAgo(0)], ["--day", dayAgo(31)], ["--day", "2026-02-30"], ["--day", "yesterday"], ["--client", "acme"], ["--client"], ["--dry-run"]]) {
      expect({ argv, exit: await run(argv) }).toEqual({ argv, exit: 2 });
    }
    expect(err).toContain("(day: out_of_window)");
    expect(err).toContain("(day: invalid)");
    expect(err).not.toContain("(input:");
    expect(err).toContain("(client: invalid)");
    expect(out).toBe("");
    expect(openrouter.requests).toEqual([]);
    expect(ecb.requests).toEqual([]);
    expect(await days()).toEqual([]);

    // The oldest day of the window is still accepted.
    expect(await run(["--day", dayAgo(30)])).toBe(0);
  });
});
