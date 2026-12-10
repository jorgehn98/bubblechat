import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { clientIdsForBilling } from "@/cores/clients";
import type * as Clients from "@/cores/clients";
import { dailyCostByClient } from "@/cores/models";
import type * as Models from "@/cores/models";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { listEvents } from "@/platform/events";

import { clientBreakdown, clientTotal, closeMonthJob, closePreviousMonth, setClientPricing } from ".";
import { latestClose } from "./internal/closes";
import { admin, aiCall, aiDay, clearMoneyData, manualInfra, newClient, railwayInfra, rate, resetMoneyData, setNow, synced, usage } from "./internal/test-db";

/** The clients whose breakdown read fails. */
const broken = vi.hoisted(() => new Set<string>());

// The real cost reads, except where a test makes one fail.
vi.mock("@/cores/models", async (importOriginal) => {
  const actual = await importOriginal<typeof Models>();
  return {
    ...actual,
    dailyCostByClient: vi.fn<typeof Models.dailyCostByClient>(actual.dailyCostByClient),
    costBreakdown: vi.fn<typeof Models.costBreakdown>(async (input) => {
      if (broken.has(input.clientId)) throw new TypeError("told to fail");
      return actual.costBreakdown(input);
    }),
  };
});

// The real list, except where a test makes it fail.
vi.mock("@/cores/clients", async (importOriginal) => {
  const actual = await importOriginal<typeof Clients>();
  return { ...actual, clientIdsForBilling: vi.fn<typeof Clients.clientIdsForBilling>(actual.clientIdsForBilling) };
});

const NOV = "2001-11-01";

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(async () => {
  vi.useRealTimers();
  await clearMoneyData();
  await closeDb();
});
beforeEach(async () => {
  await resetMoneyData();
  setNow("2001-12-03T06:00:00Z");
  await rate("2001-10-30");
});

/** The close events, in a stable order: whose they are and their code. */
const failures = async () =>
  (await Promise.all(["billing.close_failed", "billing.close_run_failed"].map((code) => listEvents({ code, limit: 20 }))))
    .flatMap((page) => page.items)
    .map(({ code, level, clientId, data }) => ({ code, level, clientId, data }))
    .toSorted((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
const failed = (clientId: string, code: string) => ({ code: "billing.close_failed", level: "warn", clientId, data: { code } });
const runFailed = (code: string) => ({ code: "billing.close_run_failed", level: "warn", clientId: null, data: { code } });
const sorted = (events: ReturnType<typeof failed | typeof runFailed>[]) => events.toSorted((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
const closes = async () => (await getDb().execute<{ n: string }>(sql`select count(*)::text as n from bil_month_closes`))[0]?.n;

describe("billing.close-month", () => {
  it("runs every day at 06:00 UTC", () => {
    expect(closeMonthJob).toMatchObject({ name: "billing.close-month", options: { cron: "0 6 * * *" } });
  });

  it("does nothing before the 3rd, then closes the previous month of every client billed in it, once", async () => {
    const [withAi, withManual, withRailway, withFee, idle] = [await newClient(), await newClient(), await newClient(), await newClient(), await newClient()];
    const young = await newClient("2001-12-01T00:00:00Z");
    await aiCall(withAi, "2001-11-10", "12.5");
    await aiCall(withAi, "2001-12-01", "99");
    await manualInfra(withManual, "40");
    await railwayInfra(withRailway);
    await usage(withRailway, "2001-11-30", "5");
    await synced("2001-12-02");
    for (const clientId of [withFee, young]) await setClientPricing(admin, { clientId, monthlyFee: "15", marginPct: null });

    setNow("2001-12-02T23:59:59Z");
    expect(await closePreviousMonth()).toEqual({ closed: 0, failed: 0 });
    expect(await closes()).toBe("0");

    setNow("2001-12-03T06:00:00Z");
    expect(await closePreviousMonth()).toEqual({ closed: 5, failed: 0 });
    // ai 10.00 and the default commission of 5.5 %.
    expect(await latestClose(withAi, NOV)).toMatchObject({
      revision: 1,
      closedBy: "job",
      ai: "10.00",
      total: "10.55",
      breakdown: { byBot: [{ botId: "bot_1", amount: "10.00" }], byModel: [{ model: "vendor/model", amount: "10.00" }], byPurpose: [{ purpose: "chat", amount: "10.00" }] },
    });
    expect(await latestClose(withManual, NOV)).toMatchObject({ infra: "40.00", total: "40.00" });
    expect(await latestClose(withRailway, NOV)).toMatchObject({ infra: "4.00" });
    expect(await latestClose(withFee, NOV)).toMatchObject({ fee: "15.00", total: "15.00" });
    // Nothing to charge is a figure too.
    expect(await latestClose(idle, NOV)).toMatchObject({ total: "0.00" });
    expect(await latestClose(young, NOV)).toBeNull();
    expect((await clientBreakdown(admin, { clientId: withAi, month: NOV })).splits.byModel).toEqual([{ key: "vendor/model", amount: "10.00" }]);

    setNow("2001-12-20T06:00:00Z");
    expect(await closePreviousMonth()).toEqual({ closed: 0, failed: 0 });
    expect(await closes()).toBe("5");
    expect(await failures()).toEqual([]);
  });

  it("does not let a fee set after the 3rd change the month before", async () => {
    const client = await newClient();
    expect(await closePreviousMonth()).toEqual({ closed: 1, failed: 0 });
    setNow("2001-12-10T06:00:00Z");
    await setClientPricing(admin, { clientId: client, monthlyFee: "50", marginPct: null });
    expect(await closePreviousMonth()).toEqual({ closed: 0, failed: 0 });
    expect(await clientTotal(admin, { clientId: client })).toMatchObject({ toDate: "50.00", previous: [{ month: NOV, total: "0.00", provisional: false }] });
  });

  it("waits for the rate, telling each client that waits, and closes them the next run", async () => {
    await getDb().execute(sql`delete from bil_fx_rates`);
    const [first, second] = [await newClient(), await newClient()];
    for (const clientId of [first, second]) await aiDay(clientId, "2001-11-10", "12.5");

    expect(await closePreviousMonth()).toEqual({ closed: 0, failed: 2 });
    expect(await failures()).toEqual(sorted([failed(first, "no_rate"), failed(second, "no_rate")]));

    await rate("2001-11-02");
    setNow("2001-12-04T06:00:00Z");
    expect(await closePreviousMonth()).toEqual({ closed: 2, failed: 0 });
    expect(await latestClose(first, NOV)).toMatchObject({ ai: "10.00" });
  });

  it("does not close a Railway client until its month has been synced whole, and tries again the next day", async () => {
    const [linked, manual] = [await newClient(), await newClient()];
    await railwayInfra(linked);
    await usage(linked, "2001-11-12", "5");
    await manualInfra(manual, "40");
    // Half synced: the last day was stored while it was still running.
    await synced("2001-11-30");

    expect(await closePreviousMonth()).toEqual({ closed: 1, failed: 1 });
    expect(await latestClose(linked, NOV)).toBeNull();
    expect(await failures()).toEqual([failed(linked, "infra_stale")]);

    await usage(linked, "2001-11-30", "5");
    await synced("2001-12-01");
    setNow("2001-12-04T06:00:00Z");
    expect(await closePreviousMonth()).toEqual({ closed: 1, failed: 0 });
    expect(await latestClose(linked, NOV)).toMatchObject({ infra: "8.00" });
  });

  it("does not close a Railway client whose month was not read from its first day", async () => {
    const linked = await newClient();
    await railwayInfra(linked);
    // The first sync ran late and starts in the middle of the month to close.
    await synced("2001-12-02", "2001-11-15");

    expect(await closePreviousMonth()).toEqual({ closed: 0, failed: 1 });
    expect(await latestClose(linked, NOV)).toBeNull();
    expect(await failures()).toEqual([failed(linked, "infra_uncovered")]);
  });

  it("closes the others when one client fails or has an unpriced day, and tells each", async () => {
    const [unpriced, failing, fine] = [await newClient(), await newClient(), await newClient()];
    await railwayInfra(unpriced);
    await usage(unpriced, "2001-11-12", "1", "T56_UNPRICED");
    await synced("2001-12-02");
    await aiDay(failing, "2001-11-10", "1");
    broken.add(failing);
    await aiDay(fine, "2001-11-10", "1");

    expect(await closePreviousMonth()).toEqual({ closed: 1, failed: 2 });
    expect(await latestClose(fine, NOV)).not.toBeNull();
    expect(await latestClose(unpriced, NOV)).toBeNull();
    expect(await latestClose(failing, NOV)).toBeNull();
    expect(await failures()).toEqual(sorted([failed(unpriced, "infra_unpriced"), failed(failing, "TypeError")]));
  });

  it("tells a run that cannot list or read its clients once, not once a client", async () => {
    await newClient();
    await newClient();
    vi.mocked(clientIdsForBilling).mockRejectedValueOnce(new RangeError("listing"));
    expect(await closePreviousMonth()).toEqual({ closed: 0, failed: 1 });
    expect(await failures()).toEqual([runFailed("RangeError")]);

    await getDb().execute(sql`delete from plt_events where code = 'billing.close_run_failed'`);
    vi.mocked(dailyCostByClient).mockRejectedValueOnce(new TypeError("down"));
    expect(await closePreviousMonth()).toEqual({ closed: 0, failed: 2 });
    expect(await failures()).toEqual([runFailed("TypeError")]);
    expect(await closes()).toBe("0");
  });
});
