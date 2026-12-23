import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { closeDb, getDb, runMigrations } from "@/platform/db";
import { listEvents } from "@/platform/events";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import { ensureFxRates, fetchFxJob, fetchFxRates } from ".";
import { convert } from "./internal/conversion";
import { loadRates } from "./internal/load";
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
/** 12 USD of that day in EUR, with the rates a close of its month would load. */
const onFirstOf = async (day: string) => {
  const { kind, amount } = convert("12", "USD", "EUR", await loadRates({ from: day, to: day }), day) as { kind: string; amount?: string };
  return { kind, amount };
};

describe("fetchFxRates", () => {
  it("fills an empty table from 10 days before the previous month, up to today", async () => {
    ecb.rates.set("2026-11-30", "1.1");
    ecb.rates.set("2026-12-08", "1.0846");
    ecb.rates.set("2026-12-09", "1.088");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 3 });
    expect(ecb.requests).toHaveLength(1);
    expect(ecb.requests[0]).toMatchObject({ startPeriod: "2026-10-22", endPeriod: "2026-12-09" });
    expect(await stored()).toEqual({ "2026-11-30": "1.1000", "2026-12-08": "1.0846", "2026-12-09": "1.0880" });
    expect(await failures()).toEqual([]);
  });

  it("starts the previous month in the previous year in January", async () => {
    await fetchFxRates({ now: at("2026-01-05") });
    expect(ecb.requests[0]).toMatchObject({ startPeriod: "2025-11-21", endPeriod: "2026-01-05" });
  });

  it("leaves a rate for the 1st of the previous month when it is a Sunday, even on the last day of the month", async () => {
    // 2026-11-01 is a Sunday: without Friday 30 October the whole of November would have no exchange rate.
    ecb.rates.set("2026-10-30", "1.2000");
    ecb.rates.set("2026-11-02", "1.2100");
    await fetchFxRates({ now: at("2026-12-02") });
    expect(await onFirstOf("2026-11-01")).toEqual({ kind: "ok", amount: "10" });

    // 2024-12-01 is a Sunday too, and 62 days before 2025-01-31 is Saturday 30 November.
    await getDb().execute(sql`delete from bil_fx_rates`);
    ecb.rates.clear();
    ecb.rates.set("2024-11-29", "1.2000");
    ecb.rates.set("2024-12-02", "1.2100");
    await fetchFxRates({ now: at("2025-01-31") });
    expect(await onFirstOf("2024-12-01")).toEqual({ kind: "ok", amount: "10" });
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
    ecb.rates.set("2026-12-09", "1.2000");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 1 });
    expect(await stored()).toEqual({ "2026-12-08": "1.1111", "2026-12-09": "1.2000" });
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

  it("recovers a gap: asks from the day after the latest stored one when that is more than 10 days back", async () => {
    // Twelve days before the 9th is Friday the 27th of November: the 28th is the first day missing.
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-11-27', 1.0846)`);
    ecb.rates.set("2026-11-30", "1.09");
    ecb.rates.set("2026-12-09", "1.088");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 2 });
    expect(ecb.requests[0]).toMatchObject({ startPeriod: "2026-11-28", endPeriod: "2026-12-09" });
    expect(Object.keys(await stored())).toEqual(["2026-11-27", "2026-11-30", "2026-12-09"]);
  });

  it("never goes back more than 62 days to fill a gap", async () => {
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-08-03', 1.0846)`);
    await fetchFxRates({ now: at("2026-12-09") });
    // 62 days before 2026-12-09.
    expect(ecb.requests[0]).toMatchObject({ startPeriod: "2026-10-08", endPeriod: "2026-12-09" });
  });

  it("refuses the whole answer when a rate jumps more than 15 % from the previous one, stored or of the same answer", async () => {
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-12-04', 1.2000)`);
    // 1.5000 is about 24 % above 1.2100, the day before it in the same answer (a good day, not stored either).
    ecb.rates.set("2026-12-07", "1.2100");
    ecb.rates.set("2026-12-08", "1.5000");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ code: "implausible_rate" });
    expect(await stored()).toEqual({ "2026-12-04": "1.2000" });
    // Inside the same answer: nothing stored before it to compare with, only the day before.
    await getDb().execute(sql`delete from bil_fx_rates`);
    ecb.rates.clear();
    ecb.rates.set("2026-12-07", "1.1000");
    ecb.rates.set("2026-12-08", "1.4000");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ code: "implausible_rate" });
    expect(await stored()).toEqual({});
    expect((await failures()).map((event) => event.data)).toEqual([{ code: "implausible_rate" }, { code: "implausible_rate" }]);
  });

  it("takes a move of exactly 15 %, and compares with the stored rate before it", async () => {
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-11-30', 1.2000)`);
    // 1.3800 is exactly 15 % above 1.2000.
    ecb.rates.set("2026-12-08", "1.3800");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 1 });
    // One cent more is refused, against the stored 1.3800.
    ecb.rates.clear();
    ecb.rates.set("2026-12-09", "1.5871");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ code: "implausible_rate" });
    expect(Object.keys(await stored())).toEqual(["2026-11-30", "2026-12-08"]);
  });

  it("compares with an anchor only when it is at most 14 days earlier, so a long stop can heal", async () => {
    // 20 % above 1.2000.
    ecb.rates.set("2026-12-08", "1.4400");

    // A stored rate 100 days old: the market has moved on, the new rate is accepted.
    await insert("2026-08-31");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 1 });

    // 5 days old: refused.
    await getDb().execute(sql`delete from bil_fx_rates`);
    await insert("2026-12-03");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ code: "implausible_rate" });
    expect(Object.keys(await stored())).toEqual(["2026-12-03"]);

    // 14 days earlier still counts; 15 does not.
    await getDb().execute(sql`delete from bil_fx_rates`);
    await insert("2026-11-24");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ code: "implausible_rate" });
    await getDb().execute(sql`delete from bil_fx_rates`);
    await insert("2026-11-23");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 1 });
  });

  it("applies the 14 days to the days of one answer as well", async () => {
    // Only a gap of more than 14 days inside the answer escapes the comparison; a day later does not.
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-10-08', 1.2000)`);
    ecb.rates.set("2026-10-26", "1.4400"); // 18 days after the stored anchor
    ecb.rates.set("2026-10-27", "1.1000"); // the next day: 23.6 % below the one before it
    expect(await fetchFxRates({ now: at("2026-11-02") })).toEqual({ code: "implausible_rate" });
    ecb.rates.set("2026-10-27", "1.4000");
    expect(await fetchFxRates({ now: at("2026-11-02") })).toEqual({ inserted: 2 });
  });

  it("does not compare a day already stored, and an old stored rate is not a reason to refuse a new one", async () => {
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-12-07', 1.0846), ('2026-12-08', 1.0900)`);
    ecb.rates.set("2026-12-07", "1.6000"); // the ECB would be wrong, but it is stored and never overwritten
    ecb.rates.set("2026-12-09", "1.0950");
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 1 });
  });

  it("records a database error as its code only, inside the same try", async () => {
    const db = getDb();
    await db.execute(sql`alter table bil_fx_rates rename to bil_fx_rates_away`);
    try {
      expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ code: "42P01" });
    } finally {
      await db.execute(sql`alter table bil_fx_rates_away rename to bil_fx_rates`);
    }
    expect((await failures()).map((event) => event.data)).toEqual([{ code: "42P01" }]);
    expect(JSON.stringify(await failures())).not.toContain("bil_fx_rates");
  });

  it("stores nothing, and does not fail, when the ECB has no rate in the period", async () => {
    expect(await fetchFxRates({ now: at("2026-12-09") })).toEqual({ inserted: 0 });
    expect(await stored()).toEqual({});
    expect(await failures()).toEqual([]);
  });

  it("is the job it says: twice a day after the ECB publishes, with a few spaced retries that end before the next run", () => {
    expect(fetchFxJob).toMatchObject({ name: "billing.fetch-fx", options: { cron: "30 15,21 * * *", retryLimit: 3, retryDelay: 300, retryBackoff: true } });
  });

  it("asks the job to retry a failure and records it only when the last attempt fails too", async () => {
    const retryLimit = 3;
    ecb.reply(() => ({ status: 504 }));
    for (let retryCount = 0; retryCount < retryLimit; retryCount++) {
      await expect(fetchFxRates({ now: at("2026-12-09"), meta: { retryCount, retryLimit } })).rejects.toMatchObject({ code: "http_504" });
    }
    expect(await failures()).toEqual([]);
    expect(await fetchFxRates({ now: at("2026-12-09"), meta: { retryCount: retryLimit, retryLimit } })).toEqual({ code: "http_504" });
    expect((await failures()).map((event) => event.data)).toEqual([{ code: "http_504" }]);

    // A retry that works leaves the rate and no other event.
    ecb.reply(null);
    ecb.rates.set("2026-12-08", "1.09");
    expect(await fetchFxRates({ now: at("2026-12-09"), meta: { retryCount: 1, retryLimit } })).toEqual({ inserted: 1 });
    expect(await failures()).toHaveLength(1);
  });
});

const queued = async () =>
  Number((await getDb().execute<{ count: string }>(sql`select count(*)::text as count from pgboss.job where name = ${fetchFxJob.name} and state = 'created'`))[0]?.count);
const insert = (day: string) => getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values (${day}, 1.2000)`);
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
