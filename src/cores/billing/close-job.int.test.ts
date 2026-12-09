import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { closeDb, getDb, runMigrations } from "@/platform/db";
import { listEvents } from "@/platform/events";

import { clientBreakdown, closeMonthJob, closePreviousMonth, setClientPricing } from ".";
import { latestClose } from "./internal/closes";
import { admin, clearMoneyData, manualInfra, newClient, railwayInfra, rate, resetMoneyData, setNow, usage } from "./internal/test-db";
import { fakeAi } from "./internal/test-kit";

vi.mock("./internal/ai-costs", async () => (await import("./internal/test-kit")).aiCostsDouble);

const NOV = "2026-11-01";

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(async () => {
  vi.useRealTimers();
  await clearMoneyData();
  await closeDb();
});
beforeEach(async () => {
  await resetMoneyData();
  setNow("2026-12-03T06:00:00Z");
  await rate("2026-10-30");
});

const failures = async () =>
  (await listEvents({ code: "billing.close_failed", limit: 20 })).items
    .map(({ level, data }) => ({ level, ...data }))
    .toSorted((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
const closes = async () => (await getDb().execute<{ n: string }>(sql`select count(*)::text as n from bil_month_closes`))[0]?.n;

describe("billing.close-month", () => {
  it("runs every day at 06:00 UTC", () => {
    expect(closeMonthJob).toMatchObject({ name: "billing.close-month", options: { cron: "0 6 * * *" } });
  });

  it("does nothing before the 3rd, then closes the previous month of the clients with some cost or fee, once", async () => {
    const [withAi, withManual, withRailway, withFee, idle] = [await newClient(), await newClient(), await newClient(), await newClient(), await newClient()];
    const young = await newClient("2026-12-01T00:00:00Z");
    fakeAi.day(withAi, "2026-11-10", "12.5");
    fakeAi.day(withAi, "2026-12-01", "99");
    fakeAi.breakdowns.set(withAi, { byBot: [{ key: "bot_1", usd: "12.5" }], byModel: [{ key: null, usd: "12.5" }], byPurpose: [{ key: null, usd: "12.5" }] });
    await manualInfra(withManual, "40");
    await railwayInfra(withRailway);
    await usage(withRailway, "2026-11-30", "5");
    for (const clientId of [withFee, young]) await setClientPricing(admin, { clientId, monthlyFee: "15", marginPct: null });

    setNow("2026-12-02T23:59:59Z");
    expect(await closePreviousMonth()).toEqual({ closed: 0, failed: 0 });
    expect(await closes()).toBe("0");

    setNow("2026-12-03T06:00:00Z");
    expect(await closePreviousMonth()).toEqual({ closed: 4, failed: 0 });
    // ai 10.00 and the default commission of 5.5 %.
    expect(await latestClose(withAi, NOV)).toMatchObject({
      revision: 1,
      closedBy: "job",
      ai: "10.00",
      total: "10.55",
      breakdown: { byBot: [{ botId: "bot_1", amount: "10.00" }], byModel: [{ model: null, amount: "10.00" }], byPurpose: [{ purpose: null, amount: "10.00" }] },
    });
    expect(await latestClose(withManual, NOV)).toMatchObject({ infra: "40.00", total: "40.00" });
    expect(await latestClose(withRailway, NOV)).toMatchObject({ infra: "4.00" });
    expect(await latestClose(withFee, NOV)).toMatchObject({ fee: "15.00", total: "15.00" });
    for (const clientId of [idle, young]) expect(await latestClose(clientId, NOV)).toBeNull();
    expect((await clientBreakdown(admin, { clientId: withAi, month: NOV })).splits.byModel).toEqual([{ key: null, amount: "10.00" }]);

    setNow("2026-12-20T06:00:00Z");
    expect(await closePreviousMonth()).toEqual({ closed: 0, failed: 0 });
    expect(await closes()).toBe("4");
    expect(await failures()).toEqual([]);
  });

  it("waits for the rate, reporting how many clients wait, and closes them the next run", async () => {
    await getDb().execute(sql`delete from bil_fx_rates`);
    const [first, second] = [await newClient(), await newClient()];
    for (const clientId of [first, second]) fakeAi.day(clientId, "2026-11-10", "12.5");

    expect(await closePreviousMonth()).toEqual({ closed: 0, failed: 2 });
    expect(await failures()).toEqual([{ level: "warn", code: "no_rate", count: 2 }]);

    await rate("2026-11-02");
    setNow("2026-12-04T06:00:00Z");
    expect(await closePreviousMonth()).toEqual({ closed: 2, failed: 0 });
    expect(await latestClose(first, NOV)).toMatchObject({ ai: "10.00" });
  });

  it("closes the others when one client fails or has an unpriced day, and tells each code once", async () => {
    const [unpriced, broken, fine] = [await newClient(), await newClient(), await newClient()];
    await railwayInfra(unpriced);
    await usage(unpriced, "2026-11-12", "1", "T56_UNPRICED");
    fakeAi.day(broken, "2026-11-10", "1");
    fakeAi.failing.add(broken);
    fakeAi.day(fine, "2026-11-10", "1");

    expect(await closePreviousMonth()).toEqual({ closed: 1, failed: 2 });
    expect(await latestClose(fine, NOV)).not.toBeNull();
    expect(await latestClose(unpriced, NOV)).toBeNull();
    expect(await latestClose(broken, NOV)).toBeNull();
    expect(await failures()).toEqual([
      { level: "warn", code: "infra_unpriced", count: 1 },
      { level: "warn", code: "TypeError", count: 1 },
    ]);
  });
});