import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { closeDb, getDb, runMigrations } from "@/platform/db";
import { listEvents } from "@/platform/events";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import { ensureFxRates, fetchFxJob, fetchFxRates } from ".";
import { startFakeEcb, type FakeEcb } from "./internal/test-kit";

const url = inject("testDatabaseUrl");
let ecb: FakeEcb;

beforeAll(async () => {
  ecb = await startFakeEcb();
  // Before the first getEnv(), which caches the configuration.
  process.env.ECB_API_URL = ecb.url;
  await runMigrations(url);
});
beforeEach(async () => {
  ecb.reply(null);
  ecb.rates.clear();
  ecb.requests.length = 0;
  const db = getDb();
  await db.execute(sql`delete from bil_fx_rates`);
  await db.execute(sql`delete from plt_events where code = 'billing.fx_failed'`);
});
afterAll(async () => {
  await ecb.close();
  await closeDb();
});

const stored = async () =>
  Object.fromEntries((await getDb().execute<{ day: string; rate: string }>(sql`select day::text as day, usd_per_eur::text as rate from bil_fx_rates order by day`)).map((row) => [row.day, row.rate]));
const failures = async () => (await listEvents({ code: "billing.fx_failed", limit: 20 })).items;
const at = (day: string) => new Date(`${day}T10:00:00Z`);

describe("fetchFxRates", () => {
  it("fills an empty table from the first day of the previous month, up to today", async () => {
    ecb.rates.set("2026-11-30", "1.1");
    ecb.rates.set("2026-12-08", "1.0846");
    ecb.rates.set("2026-12-09", "1.088");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 3 });
    expect(ecb.requests).toHaveLength(1);
    expect(ecb.requests[0]).toMatchObject({ startPeriod: "2026-11-01", endPeriod: "2026-12-09" });
    expect(await stored()).toEqual({ "2026-11-30": "1.1000", "2026-12-08": "1.0846", "2026-12-09": "1.0880" });
    expect(await failures()).toEqual([]);
  });

  it("starts the previous month in the previous year in January", async () => {
    await fetchFxRates({ now: at("2026-01-05") });
    expect(ecb.requests[0]).toMatchObject({ startPeriod: "2025-12-01", endPeriod: "2026-01-05" });
  });

  it("asks only for the last 10 days once there are rates", async () => {
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-12-08', 1.0846)`);
    ecb.rates.set("2026-12-09", "1.088");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 1 });
    expect(ecb.requests[0]).toMatchObject({ startPeriod: "2026-11-29", endPeriod: "2026-12-09" });
  });

  it("never overwrites a day already stored: a rate does not change once published", async () => {
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-12-08', 1.1111)`);
    ecb.rates.set("2026-12-08", "1.2222");
    ecb.rates.set("2026-12-09", "1.3333");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 1 });
    expect(await stored()).toEqual({ "2026-12-08": "1.1111", "2026-12-09": "1.3333" });
    // Asking again changes nothing.
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 0 });
  });

  it("records billing.fx_failed with the code and keeps the stored rates, then recovers", async () => {
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-12-04', 1.0846)`);
    ecb.reply(() => ({ status: 503, body: "<html>secret body</html>" }));
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ code: "http_503" });
    ecb.reply(() => ({ body: "<html><body>Maintenance</body></html>" }));
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ code: "unexpected_format" });

    const events = await failures();
    expect(events.map((event) => ({ level: event.level, data: event.data })).toReversed()).toEqual([
      { level: "warn", data: { code: "http_503" } },
      { level: "warn", data: { code: "unexpected_format" } },
    ]);
    expect(JSON.stringify(events)).not.toContain("secret body");
    expect(await stored()).toEqual({ "2026-12-04": "1.0846" });

    ecb.reply(null);
    ecb.rates.set("2026-12-08", "1.09");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 1 });
  });

  it("stores nothing, and does not fail, when the ECB has no rate in the period", async () => {
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 0 });
    expect(await stored()).toEqual({});
    expect(await failures()).toEqual([]);
  });

  it("is the job it says: twice a day after the ECB publishes, no retries", () => {
    expect(fetchFxJob).toMatchObject({ name: "billing.fetch-fx", options: { cron: "30 15,21 * * *", retryLimit: 0 } });
  });
});

const queued = async () =>
  Number((await getDb().execute<{ count: string }>(sql`select count(*)::text as count from pgboss.job where name = ${fetchFxJob.name} and state = 'created'`))[0]?.count);
const withLatest = (day: string) => getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values (${day}, 1.0846)`);

describe("ensureFxRates", () => {
  it("does not stop the server when the queue is not running: it says no and logs a code", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await ensureFxRates({ now: at("2026-12-09") })).toBe(false);
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0]?.[0])).toMatch(/^Could not check the exchange rates: \w+$/);
    } finally {
      log.mockRestore();
    }
  });

  describe("with the queue running", () => {
    beforeAll(async () => {
      registerJob(fetchFxJob.name, async () => undefined, fetchFxJob.options);
      await startSender({ url });
    });
    afterAll(() => stopWorker({ timeoutMs: 5_000 }));
    beforeEach(async () => {
      await getDb().execute(sql`delete from pgboss.job where name = ${fetchFxJob.name}`);
    });
    it("queues one fetch when the table is empty, and not a second while it waits", async () => {
      expect(await ensureFxRates({ now: at("2026-12-09") })).toBe(true);
      expect(await ensureFxRates({ now: at("2026-12-09") })).toBe(true);
      expect(await queued()).toBe(1);
    });

    it("queues a fetch when the latest rate is older than the previous weekday", async () => {
      await withLatest("2026-12-07"); // Wednesday the 9th: the previous weekday is Tuesday the 8th
      expect(await ensureFxRates({ now: at("2026-12-09") })).toBe(true);
      expect(await queued()).toBe(1);
    });

    it("queues nothing when the previous weekday's rate is there", async () => {
      await withLatest("2026-12-08");
      expect(await ensureFxRates({ now: at("2026-12-09") })).toBe(false);
      // Monday the 7th, Sunday the 6th and Saturday the 5th all expect Friday the 4th.
      await getDb().execute(sql`delete from bil_fx_rates`);
      await withLatest("2026-12-04");
      for (const day of ["2026-12-07", "2026-12-06", "2026-12-05"]) expect(await ensureFxRates({ now: at(day) })).toBe(false);
      expect(await queued()).toBe(0);
    });
  });
});
