import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { archiveClient, restoreClient } from "@/cores/clients";
import { costBreakdown, dailyCostByClient } from "@/cores/models";
import type * as Models from "@/cores/models";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import {
  breakdown,
  clientBreakdown,
  clientTotal,
  recloseMonth,
  setClientPricing,
  setInstanceBilling,
  toInstanceCurrency,
} from ".";
import { closeMonth } from "./internal/closes";
import { admin, aiCall, aiDay, aiFigure, clearMoneyData, manualInfra, newClient, railwayInfra, rate, resetMoneyData, setNow, synced, usage, connected } from "./internal/test-db";

// The real cost reads, watched: to count the calls and to make one fail.
vi.mock("@/cores/models", async (importOriginal) => {
  const actual = await importOriginal<typeof Models>();
  return {
    ...actual,
    costBreakdown: vi.fn<typeof Models.costBreakdown>(actual.costBreakdown),
    dailyCostByClient: vi.fn<typeof Models.dailyCostByClient>(actual.dailyCostByClient),
  };
});

// Today is 2001-12-09 (before any other test's client exists): December is open, November is provisional until it is closed.
const DEC = "2001-12-01";
const NOV = "2001-11-01";
const OCT = "2001-10-01";

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(async () => {
  vi.useRealTimers();
  await clearMoneyData();
  await closeDb();
});

/** Client A: fee 20 and margin 10 %, Railway. B: manual 25 EUR and the instance key. C: no infrastructure source. */
let a = "";
let b = "";
let c = "";

beforeEach(async () => {
  await resetMoneyData();
  setNow("2001-12-09T10:00:00Z");
  // A EUR instance with a 10 % commission and 1.25 USD per EUR from before every day read.
  await setInstanceBilling(admin, { openrouterFeePct: "10" });
  await rate("2001-10-30");
  [a, b, c] = [await newClient(), await newClient(), await newClient()];

  await setClientPricing(admin, { clientId: a, monthlyFee: "20", marginPct: "10" });
  await railwayInfra(a);
  // Connected, and read from long before every month read here; nothing says up to when.
  await connected();
  await aiDay(a, "2001-11-10", "25");
  await usage(a, "2001-11-10", "12.5");
  await aiDay(a, "2001-12-05", "10");
  // Not reconciled, and one call still waiting for its cost.
  await aiCall(a, "2001-12-07", "5");
  await aiCall(a, "2001-12-07", null);
  await usage(a, "2001-12-07", "5");

  await manualInfra(b, "25");
  await aiCall(b, "2001-12-01", "2.50", { keyMode: "instance" });

  await aiDay(c, "2001-12-05", "5");
});

const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });
const fieldsOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof InvalidInputError ? error.fields : error),
  );
const rowsOf = async (month: string, ids: string[] = [a, b, c]) => {
  const result = await breakdown(admin, { month, clientIds: ids });
  return { ...result, of: (id: string) => result.clients.find((client) => client.clientId === id)! };
};

describe("clientTotal", () => {
  it("gives the client the month so far, its forecast and the previous month, and nothing of the breakdown", async () => {
    // So far: ai 15 USD = 12.00, infra 5 USD = 4.00, commission 1.20, margin 1.72, fee 20: 38.92.
    // Forecast: the 14 days before today average 15/14 of AI and 5/14 of infra, for 22 days more.
    // November: ai 20.00, infra 10.00, commission 2.00, margin 3.20, fee 20: 55.20.
    expect(await clientTotal(asClient(a), { clientId: a })).toEqual({
      currency: "EUR",
      taxes: "excluded",
      month: DEC,
      today: "2001-12-09",
      daysElapsed: 9,
      daysInMonth: 31,
      toDate: "38.92",
      forecast: "68.66",
      missing: null,
      previous: [{ month: NOV, currency: "EUR", total: "55.20", provisional: true, missing: null }],
      freshness: { reconciledThrough: "2001-12-05" },
    });
    // The admin sees what the client sees.
    expect(await clientTotal(admin, { clientId: a })).toEqual(await clientTotal(asClient(a), { clientId: a }));
  });

  it("answers another client's id, an unknown one and a malformed one the same way", async () => {
    for (const clientId of [b, randomUUID(), "nope", a.toUpperCase()]) {
      await expect(clientTotal(asClient(a), { clientId })).rejects.toThrow(NotFoundError);
    }
    await expect(clientTotal(admin, { clientId: randomUUID() })).rejects.toThrow(NotFoundError);
    await expect(clientTotal(admin, { clientId: "nope" })).rejects.toThrow(NotFoundError);
  });

  it("lists the closed months with their own currency and the month before while it is billed and open to change", async () => {
    await synced("2001-12-09");
    // October closed twice: only the latest revision shows. September never closed is not listed.
    await closeMonth({ clientId: a, month: OCT, costs: { days: [], manual: null }, breakdown: { byBot: [], byModel: [], byPurpose: [] }, by: "job" });
    await setClientPricing(admin, { clientId: a, monthlyFee: "30", marginPct: "10" });
    await recloseMonth(admin, { clientId: a, month: OCT });
    await aiDay(a, "2001-09-10", "100");
    await setInstanceBilling(admin, { currency: "USD" });

    // November live in the new currency: ai 25, infra 12.5, commission 2.5, margin 4, fee 30.
    expect((await clientTotal(asClient(a), { clientId: a })).previous).toEqual([
      { month: NOV, currency: "USD", total: "74.00", provisional: true, missing: null },
      { month: OCT, currency: "EUR", total: "30.00", provisional: false, missing: null },
    ]);
  });

  it("lists the month before of any client billed in it, with nothing to charge too, and none of one created after it", async () => {
    const idle = await newClient();
    const young = await newClient("2001-12-02T00:00:00Z");
    await setClientPricing(admin, { clientId: young, monthlyFee: "50", marginPct: null });
    expect(await clientTotal(admin, { clientId: idle })).toMatchObject({
      toDate: "0.00",
      forecast: "0.00",
      previous: [{ month: NOV, total: "0.00", provisional: true }],
    });
    expect(await clientTotal(admin, { clientId: young })).toMatchObject({ toDate: "50.00", forecast: "50.00", previous: [] });
  });

  it("averages the history from the day the client was created", async () => {
    const recent = await newClient("2001-12-05T23:00:00Z");
    await aiDay(recent, "2001-12-05", "5");
    // 5 USD over the 4 days since: 1 EUR a day for 22 days more, plus the 4 EUR so far and 10 % of commission.
    expect(await clientTotal(admin, { clientId: recent })).toMatchObject({ toDate: "4.40", forecast: "28.60" });
    expect((await rowsOf(DEC, [recent])).of(recent).forecast).toBe("28.60");
    expect((await clientBreakdown(admin, { clientId: recent, month: DEC })).forecast).toBe("28.60");
  });

  it("forecasts the infrastructure of a client created today from the Railway usage read before it existed", async () => {
    const fresh = await newClient("2001-12-09T08:00:00Z");
    await railwayInfra(fresh);
    for (let day = 25; day <= 30; day++) await usage(fresh, `2001-11-${day}`, "1.25");
    for (let day = 1; day <= 9; day++) await usage(fresh, `2001-12-0${day}`, "1.25");
    await aiDay(fresh, "2001-12-09", "2.50");
    // So far: infra 9 days of 1 EUR, ai 2.00 and commission 0.20: 11.20. Forecast: infra 1 EUR a day of the 14 before
    // today for 22 days more (31.00 in all); the AI has no day since the client exists, so only today's counts: 33.20.
    expect(await clientTotal(asClient(fresh), { clientId: fresh })).toMatchObject({ toDate: "11.20", forecast: "33.20", missing: null });
    expect((await rowsOf(DEC, [fresh])).of(fresh)).toMatchObject({ amounts: { infra: "9.00", ai: "2.00", total: "11.20" }, forecast: "33.20", missing: null });
  });

  it("averages the Railway usage only from the day it was read, without calling the days before uncovered", async () => {
    // Read from the 1st: the 25th to the 30th of November are before the client and before Railway, so they are left out.
    await synced("2001-12-09", "2001-12-01");
    const fresh = await newClient("2001-12-09T08:00:00Z");
    await railwayInfra(fresh);
    await usage(fresh, "2001-11-30", "100");
    await usage(fresh, "2001-12-01", "10");
    // So far the 1st's 10 USD: 8.00. Forecast: 10 USD over the 8 days from the 1st to the 8th, 1 EUR a day for 22 days.
    expect((await rowsOf(DEC, [fresh])).of(fresh)).toMatchObject({ amounts: { total: "8.00" }, forecast: "30.00", missing: null });
  });

  it("has no forecast, only the month so far, for a client created today with nothing to average", async () => {
    const fresh = await newClient("2001-12-09T08:00:00Z");
    await manualInfra(fresh, "25");
    expect((await rowsOf(DEC, [fresh])).of(fresh)).toMatchObject({ amounts: { infra: "25.00", total: "25.00" }, forecast: null, missing: "no_history" });
    // The client is told why, as it is: no part of the cost is named.
    expect(await clientTotal(asClient(fresh), { clientId: fresh })).toMatchObject({ toDate: "25.00", forecast: null, missing: "no_history" });
  });

  it("tells a client that a figure is unavailable, never which part of the cost is missing", async () => {
    await usage(a, "2001-12-06", "3", "T56_UNPRICED");
    await usage(a, "2001-11-06", "3", "T56_UNPRICED");
    expect(await clientTotal(asClient(a), { clientId: a })).toMatchObject({
      toDate: null,
      missing: "unavailable",
      previous: [{ month: NOV, total: null, missing: "unavailable" }],
    });
  });

  it("says why instead of showing a figure when a USD cost has no rate", async () => {
    await getDb().execute(sql`delete from bil_fx_rates`);
    expect(await clientTotal(asClient(a), { clientId: a })).toMatchObject({
      toDate: null,
      forecast: null,
      missing: "no_rate",
      previous: [{ month: NOV, total: null, provisional: true, missing: "no_rate" }],
    });
  });
});

describe("breakdown", () => {
  it("gives each client's open month with its flags, and the sums of their rounded components", async () => {
    const result = await rowsOf(DEC);
    expect(result.of(a)).toEqual({
      clientId: a,
      status: "open",
      billable: true,
      currency: "EUR",
      amounts: { fee: "20.00", infra: "4.00", ai: "12.00", commission: "1.20", margin: "1.72", total: "38.92" },
      forecast: "68.66",
      variable: "18.92",
      missing: null,
      feePct: "10.00",
      marginPct: "10.00",
      flags: { estimatedDays: 1, instanceKey: false, noInfraSource: false, defaultFee: false, defaultMargin: false },
      close: null,
    });
    expect(result.of(b)).toMatchObject({
      amounts: { fee: "0.00", infra: "25.00", ai: "2.00", commission: "0.20", margin: "0.00", total: "27.20" },
      forecast: "30.65",
      flags: { estimatedDays: 1, instanceKey: true, noInfraSource: false, defaultFee: true, defaultMargin: true },
    });
    // No source: the infrastructure is unknown, not 0, and the total is computed without it.
    expect(result.of(c)).toMatchObject({
      amounts: { infra: null, ai: "4.00", commission: "0.40", total: "4.40" },
      forecast: "11.32",
      missing: null,
      flags: { estimatedDays: 0, noInfraSource: true },
    });
    expect(result.totals).toEqual({
      fee: "20.00",
      infra: "29.00",
      ai: "18.00",
      commission: "1.80",
      margin: "1.72",
      total: "70.52",
      forecast: "110.63",
      variable: "50.52",
      cost: "47.00",
    });
    expect(result).toMatchObject({ month: DEC, currency: "EUR", excluded: 0, notBilled: 0 });
    expect(result.freshness).toEqual({ reconciledThrough: "2001-12-05", railway: { at: null, status: "ready", errorCode: null }, fx: { day: "2001-10-30", usdPerEur: "1.2500" } });
  });

  it("reads every source once for all the clients, and without ids takes every client billed that month", async () => {
    vi.mocked(dailyCostByClient).mockClear();
    const young = await newClient("2001-12-02T00:00:00Z");
    const gone = await newClient();
    await archiveClient(admin, gone);
    await getDb().execute(sql`update cli_clients set archived_at = '2001-11-15' where id = ${gone}::uuid`);

    const december = await breakdown(admin, { month: DEC });
    expect(december.clients.map((client) => client.clientId).toSorted()).toEqual([a, b, c, young].toSorted());
    expect(dailyCostByClient).toHaveBeenCalledTimes(1);
    const november = await breakdown(admin, { month: NOV });
    expect(november.clients.map((client) => client.clientId).toSorted()).toEqual([a, b, c, gone].toSorted());
  });

  it("shows no figure that needs a rate it does not have, in the rows or in the totals", async () => {
    await getDb().execute(sql`delete from bil_fx_rates`);
    const result = await rowsOf(DEC);
    expect(result.of(a)).toMatchObject({
      amounts: { fee: "20.00", infra: null, ai: null, commission: null, margin: null, total: null },
      forecast: null,
      variable: null,
      missing: "no_rate",
    });
    expect(result.totals).toEqual({ fee: "20.00", infra: null, ai: null, commission: null, margin: null, total: null, forecast: null, variable: null, cost: null });
  });

  it("keeps the AI of a month with an unpriced Railway day and leaves out what depends on it", async () => {
    // A product of a real price has more decimals than the money module takes unless the read rounds it.
    await usage(a, "2001-12-06", "1000", "T56_FINE");
    expect((await rowsOf(DEC)).of(a)).toMatchObject({ amounts: { infra: "4.37", total: expect.any(String) }, missing: null });

    await usage(a, "2001-12-06", "3", "T56_UNPRICED");
    const result = await rowsOf(DEC);
    expect(result.of(a)).toMatchObject({
      amounts: { fee: "20.00", infra: null, ai: "12.00", commission: "1.20", margin: null, total: null },
      forecast: null,
      missing: "infra_unpriced",
    });
    expect(result.totals).toMatchObject({ ai: "18.00", commission: "1.80", infra: null, total: null, cost: null });
  });

  it("counts the month so far of a client with no history yet in the forecast total", async () => {
    const fresh = await newClient("2001-12-09T08:00:00Z");
    await manualInfra(fresh, "25");
    const result = await rowsOf(DEC, [a, fresh]);
    // The row keeps its dash; the total is A's forecast, 68.66, plus the new client's 25.00 so far.
    expect(result.of(fresh)).toMatchObject({ forecast: null, missing: "no_history" });
    expect(result.totals.forecast).toBe("93.66");
  });

  it("forecasts no more AI for a client archived during the month, but does its infrastructure", async () => {
    await archiveClient(admin, a);
    // So far 38.92, as while it was active. Infra goes on at 5/14 USD a day for 22 days: 10.29 in all; margin 10 % of
    // ai 12.00, commission 1.20 and that: 2.35. With the fee of 20: 45.84.
    const result = await rowsOf(DEC);
    expect(result.of(a)).toMatchObject({ amounts: { total: "38.92" }, forecast: "45.84", missing: null });
    // B's 30.65 and C's 11.32 stay as they were.
    expect(result.totals.forecast).toBe("87.81");
    expect((await clientBreakdown(admin, { clientId: a, month: DEC })).forecast).toBe("45.84");
    expect((await clientTotal(admin, { clientId: a })).forecast).toBe("45.84");

    // Without Railway there is nothing left to average, and the forecast is the month so far, not a dash.
    await archiveClient(admin, c);
    expect((await rowsOf(DEC)).of(c)).toMatchObject({ amounts: { total: "4.40" }, forecast: "4.40", missing: null });
    await restoreClient(admin, c);
    expect((await rowsOf(DEC)).of(c).forecast).toBe("11.32");
  });

  it("gives the month so far but no forecast when only the forecast window has an unpriced day", async () => {
    await usage(a, "2001-11-28", "3", "T56_UNPRICED");
    expect((await rowsOf(DEC)).of(a)).toMatchObject({ amounts: { total: "38.92" }, forecast: null, missing: "infra_unpriced" });
  });

  it("averages the 14 days before today across months, those without cost included", async () => {
    // The window starts on the 25th of November: 28 USD more of AI there, 43 USD in all over 14 days, 22 days to go.
    await aiDay(a, "2001-11-25", "28");
    // ai: (15 + 43 / 14 * 22) / 1.25 = 66.06, infra: (5 + 5 / 14 * 22) / 1.25 = 10.29, commission 6.61,
    // margin 10 % of 82.95... = 8.30, fee 20.
    expect((await rowsOf(DEC)).of(a).forecast).toBe("111.25");
  });

  it("computes an ended month not closed yet live and whole, and a closed one from its photo", async () => {
    const live = (await rowsOf(NOV)).of(a);
    expect(live).toMatchObject({ status: "provisional", amounts: { total: "55.20" }, forecast: null, variable: "35.20", close: null });

    await closeMonth({
      clientId: a,
      month: NOV,
      costs: { days: [{ day: "2001-11-10", aiUsd: "25", aiReconciled: true, infraUsd: "12.5" }], manual: null },
      breakdown: { byBot: [], byModel: [], byPurpose: [] },
      by: "job",
    });
    // What changes afterwards does not touch the photo; the flags are those of today.
    await setClientPricing(admin, { clientId: a, monthlyFee: null, marginPct: "50" });
    await aiCall(a, "2001-11-20", "100");
    const closed = await rowsOf(NOV);
    expect(closed.of(a)).toMatchObject({
      status: "closed",
      currency: "EUR",
      amounts: { fee: "20.00", infra: "10.00", ai: "20.00", commission: "2.00", margin: "3.20", total: "55.20" },
      variable: "35.20",
      feePct: "10.00",
      marginPct: "10.00",
      // The photo holds no flags: what is estimated or default today says nothing about it.
      flags: { estimatedDays: 0, instanceKey: false, noInfraSource: false, defaultFee: false, defaultMargin: false },
      missing: null,
      close: { revision: 1, closedBy: "job", closedAt: expect.any(Date) },
    });
    // With B's manual 25 of November, still provisional.
    expect(closed.totals).toMatchObject({ total: "80.20", forecast: null });

    // After the instance changes currency, the closed month keeps its own and stays out of the sums.
    await setInstanceBilling(admin, { currency: "USD" });
    const changed = await rowsOf(NOV, [a, b]);
    // Only B's provisional month: 25 EUR of manual infrastructure in the new currency.
    expect(changed).toMatchObject({ currency: "USD", excluded: 1, totals: { total: "31.25" } });
    expect(changed.of(a)).toMatchObject({ currency: "EUR", amounts: { total: "55.20" } });
  });

  it("leaves a client nobody bills that month out of the totals", async () => {
    const young = await newClient("2001-12-02T00:00:00Z");
    await setClientPricing(admin, { clientId: young, monthlyFee: "50", marginPct: null });
    const result = await rowsOf(NOV, [a, young]);
    expect(result.of(young)).toMatchObject({ status: "provisional", billable: false, amounts: { total: "50.00" } });
    expect(result.of(a).billable).toBe(true);
    expect(result).toMatchObject({ notBilled: 1, excluded: 0, totals: { fee: "20.00", total: "55.20" } });
    expect((await clientBreakdown(admin, { clientId: young, month: NOV })).billable).toBe(false);
    // A month with a close is billed, whatever the client list says now.
    await closeMonth({ clientId: young, month: NOV, costs: { days: [], manual: null }, breakdown: { byBot: [], byModel: [], byPurpose: [] }, by: "job" });
    expect(await rowsOf(NOV, [young])).toMatchObject({ notBilled: 0, totals: { total: "50.00" } });
  });

  it("shows no infrastructure for a closed month that froze none and has no source, and keeps a frozen one", async () => {
    await synced("2001-12-09");
    await recloseMonth(admin, { clientId: c, month: NOV });
    await recloseMonth(admin, { clientId: a, month: NOV });
    await getDb().execute(sql`delete from inf_client_links where client_id = ${a}::uuid`);
    const result = await rowsOf(NOV, [a, c]);
    expect(result.of(c)).toMatchObject({ status: "closed", amounts: { infra: null, total: "0.00" }, flags: { noInfraSource: true } });
    expect(result.of(a)).toMatchObject({ status: "closed", amounts: { infra: "10.00" }, flags: { noInfraSource: false } });
    expect(result.totals.infra).toBe("10.00");
  });

  it("converts nothing in a USD instance and names the Railway sync when connected", async () => {
    await setInstanceBilling(admin, { currency: "USD" });
    await getDb().execute(sql`delete from bil_fx_rates`);
    await getDb().execute(
      sql`update inf_connection set status = 'failed', last_sync_at = '2001-12-09T06:20:00Z', last_error_code = 'http_500'`,
    );
    const result = await rowsOf(DEC, [a]);
    expect(result.of(a).amounts).toEqual({ fee: "20.00", infra: "5.00", ai: "15.00", commission: "1.50", margin: "2.15", total: "43.65" });
    expect(result.freshness).toMatchObject({ railway: { at: new Date("2001-12-09T06:20:00Z"), status: "failed", errorCode: "http_500" }, fx: null });
  });

  it("reads the current month and the 12 before it, and no other", async () => {
    expect((await breakdown(admin, { month: "2000-12-01", clientIds: [a] })).month).toBe("2000-12-01");
    expect(await fieldsOf(breakdown(admin, { month: "2000-11-01" }))).toEqual({ month: "out_of_window" });
    expect(await fieldsOf(breakdown(admin, { month: "2002-01-01" }))).toEqual({ month: "out_of_window" });
    expect(await fieldsOf(breakdown(admin, { month: "2001-12-02" }))).toEqual({ month: "invalid" });
    expect(await fieldsOf(breakdown(admin, { month: "0000-01-01" }))).toEqual({ month: "invalid" });
    expect(await fieldsOf(recloseMonth(admin, { clientId: a, month: "0000-01-01" }))).toEqual({ month: "invalid" });
    expect(await fieldsOf(clientBreakdown(admin, { clientId: a, month: "2000-11-01" }))).toEqual({ month: "out_of_window" });
    expect(await fieldsOf(recloseMonth(admin, { clientId: a, month: "2000-11-01" }))).toEqual({ month: "out_of_window" });
    expect(await fieldsOf(breakdown(admin, { month: DEC, clientIds: ["nope"] }))).toEqual({ "clientIds.0": "invalid" });
  });

  it("is only for the admin, like every read of the breakdown", async () => {
    const scope = asClient(a);
    await expect(breakdown(scope, { month: DEC, clientIds: [a] })).rejects.toThrow(ForbiddenError);
    await expect(clientBreakdown(scope, { clientId: a, month: DEC })).rejects.toThrow(ForbiddenError);
    await expect(toInstanceCurrency(scope, { amountUsd: "1", day: "2001-12-01" })).rejects.toThrow(ForbiddenError);
    await expect(recloseMonth(scope, { clientId: a, month: NOV })).rejects.toThrow(ForbiddenError);
  });
});

/** Three equal parts of 3.01, the last one unattributed. */
const thirds = (first: string, second: string) => [
  { key: first, amount: "1.01" },
  { key: second, amount: "1.00" },
  { key: null, amount: "1.00" },
];

describe("clientBreakdown", () => {
  it("splits the AI of the month by bot, model and purpose, with what cannot be attributed, adding up to it", async () => {
    await setInstanceBilling(admin, { currency: "USD" });
    const d = await newClient();
    // A pasted key's total with no call behind it cannot be attributed to anything.
    await aiFigure(d, "2001-12-02", { "*": "1.004" });
    await aiCall(d, "2001-12-03", "1.004", { botId: "bot_1", model: "vendor/a", purpose: "chat" });
    await aiCall(d, "2001-12-03", "1.004", { botId: "bot_2", model: "vendor/b", purpose: "embedding", keyMode: "instance" });

    const result = await clientBreakdown(admin, { clientId: d, month: DEC });
    expect(result).toMatchObject({
      status: "open",
      amounts: { ai: "3.01" },
      flags: { estimatedDays: 1, instanceKey: true },
      months: [{ month: NOV, total: "0.00", status: "provisional" }],
      freshness: { reconciledThrough: "2001-12-02" },
    });
    // 3.01 in three equal parts rounds to 1.00 each: the largest (the first of the tie) takes the cent left.
    expect(result.splits).toEqual({ byBot: thirds("bot_1", "bot_2"), byModel: thirds("vendor/a", "vendor/b"), byPurpose: thirds("chat", "embedding") });
  });

  it("splits a reconciled day by what OpenRouter says of each model, in the instance currency", async () => {
    await aiCall(a, "2001-12-08", "3", { botId: "bot_2" });
    // The real figure of the day is 5: all bot_2's, and by model what /activity reports.
    await aiFigure(a, "2001-12-08", { "Vendor/Model": "4", "vendor/other": "1" });
    const result = await clientBreakdown(admin, { clientId: a, month: DEC });
    // 20 USD of AI, 16.00 EUR: bot_1 15 USD and bot_2 5; vendor/model 10 reconciled + 5 estimated + 4 reported.
    expect(result.amounts.ai).toBe("16.00");
    expect(result.splits.byBot).toEqual([
      { key: "bot_1", amount: "12.00" },
      { key: "bot_2", amount: "4.00" },
    ]);
    expect(result.splits.byModel).toEqual([
      { key: "vendor/model", amount: "15.20" },
      { key: "vendor/other", amount: "0.80" },
    ]);

    await getDb().execute(sql`delete from bil_fx_rates`);
    expect((await clientBreakdown(admin, { clientId: a, month: DEC })).splits.byBot).toEqual([
      { key: "bot_1", amount: null },
      { key: "bot_2", amount: null },
    ]);
  });

  it("takes the splits of a closed month from its photo and still lists the month before as provisional", async () => {
    await rate("2001-10-01");
    await synced("2001-12-09");
    await aiCall(a, "2001-10-12", "4.2", { botId: "bot_1", model: "vendor/a" });
    await aiCall(a, "2001-10-12", "4.15", { botId: "bot_2", model: "vendor/b" });
    await aiFigure(a, "2001-10-13", { "*": "4.15" });
    await recloseMonth(admin, { clientId: a, month: OCT });
    await getDb().execute(sql`delete from mdl_calls where client_id = ${a} and at < '2001-11-01'`);

    const result = await clientBreakdown(admin, { clientId: a, month: OCT });
    expect(result).toMatchObject({ status: "closed", amounts: { ai: "10.00" }, close: { revision: 1, closedBy: "admin" } });
    expect(result.splits.byBot).toEqual([
      { key: "bot_1", amount: "3.36" },
      { key: "bot_2", amount: "3.32" },
      { key: null, amount: "3.32" },
    ]);
    expect(result.months.map(({ month, status, total }) => [month, status, total])).toEqual([
      [NOV, "provisional", "55.20"],
      [OCT, "closed", result.amounts.total],
    ]);
  });

  it("reads an ended month and the month before it apart", async () => {
    await aiFigure(a, "2001-03-12", { "*": "12.5" });
    await rate("2001-03-02");
    const result = await clientBreakdown(admin, { clientId: a, month: "2001-03-01" });
    expect(result).toMatchObject({ status: "provisional", amounts: { ai: "10.00" } });
    expect(result.splits.byBot).toEqual([{ key: null, amount: "10.00" }]);
    expect(result.months).toEqual([{ month: NOV, currency: "EUR", total: "55.20", status: "provisional", close: null, missing: null }]);
  });
});

describe("toInstanceCurrency", () => {
  it("converts with the day's rate or the last before it, without rounding", async () => {
    await rate("2001-12-02", "1.3");
    expect(await toInstanceCurrency(admin, { amountUsd: "10", day: "2001-12-01" })).toEqual({ kind: "ok", amount: "8", currency: "EUR" });
    expect(await toInstanceCurrency(admin, { amountUsd: "1", day: "2001-12-05" })).toEqual({ kind: "ok", amount: "0.769230769231", currency: "EUR" });
    expect(await toInstanceCurrency(admin, { amountUsd: "1", day: "2001-10-29" })).toEqual({ kind: "no_rate", currency: "EUR" });
    await setInstanceBilling(admin, { currency: "USD" });
    expect(await toInstanceCurrency(admin, { amountUsd: "0.000123", day: "2001-10-29" })).toEqual({ kind: "ok", amount: "0.000123", currency: "USD" });
  });

  it("refuses a negative or malformed amount and a day that does not exist", async () => {
    for (const amountUsd of ["-1", "1e3", "", 5 as unknown as string]) {
      expect(await fieldsOf(toInstanceCurrency(admin, { amountUsd, day: "2001-12-01" }))).toEqual({ amountUsd: "invalid" });
    }
    for (const day of ["2001-02-30", "0000-01-01"]) {
      expect(await fieldsOf(toInstanceCurrency(admin, { amountUsd: "1", day }))).toEqual({ day: "invalid" });
    }
  });
});

describe("recloseMonth", () => {
  it("adds a revision with the costs read now and audits it", async () => {
    await synced("2001-12-09");
    expect(await recloseMonth(admin, { clientId: a, month: NOV })).toEqual({ status: "closed", revision: 1 });
    // A late reconciliation: 12.5 USD more of AI.
    await aiDay(a, "2001-11-11", "12.5");
    expect(await recloseMonth(admin, { clientId: a, month: NOV })).toEqual({ status: "closed", revision: 2 });
    expect((await rowsOf(NOV)).of(a)).toMatchObject({ status: "closed", amounts: { ai: "30.00" }, close: { revision: 2, closedBy: "admin" } });
    const audit = (await auditFor({ type: "billing.month_close", id: NOV }, { limit: 50 })).items.filter((entry) => entry.subject.clientId === a);
    // Newest first: the correction, then the first close.
    expect(audit.map((entry) => entry.change)).toEqual([
      { action: "billing.month_reclose", fields: ["revision"] },
      { action: "billing.month_close", fields: ["revision"] },
    ]);
  });

  it("writes nothing for the open month, without a rate or with an unpriced day", async () => {
    await synced("2001-12-09");
    expect(await fieldsOf(recloseMonth(admin, { clientId: a, month: DEC }))).toEqual({ month: "not_ended" });
    await usage(a, "2001-11-12", "1", "T56_UNPRICED");
    await expect(recloseMonth(admin, { clientId: a, month: NOV })).rejects.toThrow(new ConflictError("infra_unpriced"));
    await getDb().execute(sql`delete from bil_fx_rates`);
    await aiCall(b, "2001-11-12", "1", { keyMode: "instance" });
    expect(await recloseMonth(admin, { clientId: b, month: NOV })).toEqual({ status: "no_rate" });
    expect((await rowsOf(NOV, [a, b])).clients.map((client) => client.status)).toEqual(["provisional", "provisional"]);
    expect((await auditFor({ type: "billing.month_close", id: NOV }, { limit: 50 })).items.filter((entry) => [a, b].includes(entry.subject.clientId!))).toEqual([]);
  });

  it("waits for the Railway usage of the whole month to have been read after it ended", async () => {
    const stale = () => expect(recloseMonth(admin, { clientId: a, month: NOV })).rejects.toThrow(new ConflictError("infra_stale"));
    await stale(); // Never synced.
    await synced("2001-11-15");
    await stale();
    // The last day itself was stored while it was running.
    await synced("2001-11-30");
    await stale();
    // A client without Railway does not depend on the sync.
    expect(await recloseMonth(admin, { clientId: b, month: NOV })).toEqual({ status: "closed", revision: 1 });
    await synced("2001-12-01");
    expect(await recloseMonth(admin, { clientId: a, month: NOV })).toEqual({ status: "closed", revision: 1 });
  });

  it("neither shows as 0 nor freezes a month that started before Railway was read", async () => {
    // Connected in November: the sync starts on its first day, and this client's usage on the 12th.
    await synced("2001-12-09", "2001-11-01");
    const d = await newClient();
    await railwayInfra(d);
    await usage(d, "2001-11-12", "5");

    const october = await rowsOf(OCT, [d, b, c]);
    expect(october.of(d)).toMatchObject({ amounts: { infra: null, total: null }, missing: "infra_uncovered" });
    expect(october.totals).toMatchObject({ infra: null, total: null });
    await expect(recloseMonth(admin, { clientId: d, month: OCT })).rejects.toThrow(new ConflictError("infra_uncovered"));
    // A manual amount and no source do not depend on Railway.
    expect(october.of(b)).toMatchObject({ amounts: { infra: "25.00" }, missing: null });
    expect(october.of(c)).toMatchObject({ amounts: { infra: null }, missing: null, flags: { noInfraSource: true } });

    // November was read from its first day, whenever the project began to use anything.
    expect((await rowsOf(NOV, [d])).of(d)).toMatchObject({ amounts: { infra: "4.00" }, missing: null });
    expect(await recloseMonth(admin, { clientId: d, month: NOV })).toEqual({ status: "closed", revision: 1 });
  });

  it("covers nothing once disconnected, whatever usage stays stored", async () => {
    await getDb().execute(sql`delete from inf_connection`);
    const result = await rowsOf(DEC, [a, b]);
    expect(result.of(a)).toMatchObject({ amounts: { infra: null, total: null }, missing: "infra_uncovered" });
    expect(result.of(b)).toMatchObject({ amounts: { infra: "25.00" }, missing: null });
    expect(result.freshness.railway).toBeNull();
  });

  it("gives no first close to a month the client is not billed for, and corrects one that exists", async () => {
    const young = await newClient("2001-12-02T00:00:00Z");
    await expect(recloseMonth(admin, { clientId: young, month: NOV })).rejects.toThrow(new ConflictError("not_billed"));
    await closeMonth({ clientId: young, month: NOV, costs: { days: [], manual: null }, breakdown: { byBot: [], byModel: [], byPurpose: [] }, by: "job" });
    expect(await recloseMonth(admin, { clientId: young, month: NOV })).toEqual({ status: "closed", revision: 2 });
  });

  it("reads the costs once it holds the month's lock, so a later revision never has older ones", async () => {
    await synced("2001-12-09");
    const other = postgres(inject("testDatabaseUrl"), { max: 1, onnotice: () => {} });
    let correction: ReturnType<typeof recloseMonth> | undefined;
    try {
      await other.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtextextended(${`bil_month_close:${a}:${NOV}`}, 0))`;
        correction = recloseMonth(admin, { clientId: a, month: NOV });
        await vi.waitFor(async () => {
          const [waiting] = await tx`select count(*)::int as n from pg_locks
            where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`;
          expect(waiting?.["n"]).toBe(1);
        });
        // Arrives while the correction waits.
        await aiDay(a, "2001-11-11", "12.5");
      });
      expect(await correction).toEqual({ status: "closed", revision: 1 });
    } finally {
      await other.end();
    }
    expect((await rowsOf(NOV, [a])).of(a).amounts.ai).toBe("30.00");
  });

  it("finishes more corrections at once than the pool has connections", async () => {
    await synced("2001-12-09");
    const outcomes = await Promise.all(Array.from({ length: 12 }, () => recloseMonth(admin, { clientId: a, month: NOV })));
    expect(new Set(outcomes.map((outcome) => (outcome.status === "closed" ? outcome.revision : 0))).size).toBe(12);
  });

  it("lets nothing but a code out of a failure that is not a refusal", async () => {
    await synced("2001-12-09");
    vi.mocked(costBreakdown).mockRejectedValueOnce(new TypeError("a message with 12345.67 in it"));
    const failure = await recloseMonth(admin, { clientId: a, month: NOV }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: "BillingStoreError", message: "TypeError", code: "TypeError" });
    expect(failure).not.toHaveProperty("cause");
    expect((await rowsOf(NOV, [a])).of(a).status).toBe("provisional");
  });
});
