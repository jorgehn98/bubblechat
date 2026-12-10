import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { createClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import { setClientPricing, setInstanceBilling } from "..";
import type { Breakdown } from "./breakdown";
import { closeMonth, latestClose, recloseMonthWith, type CloseCosts } from "./closes";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const MONTH = "2026-11-01";
/** The clock of every test: December, so November has ended. */
const NOW = new Date("2026-12-09T10:00:00Z");

let clientId = "";

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
  clientId = (await createClient(admin, { name: `Close ${randomUUID().slice(0, 8)}` })).id;
});
beforeEach(async () => {
  const db = getDb();
  // TRUNCATE does not fire the row trigger that keeps the closes append-only; DELETE would.
  await db.execute(sql`truncate bil_month_closes`);
  await db.execute(sql`delete from bil_settings`);
  await db.execute(sql`delete from bil_client_pricing`);
  await db.execute(sql`delete from bil_fx_rates`);
  await db.execute(sql`delete from plt_audit_log where subject_type = 'billing.month_close'`);
  // The terms of the month: a EUR instance, 5.50 % commission (the default), this client's fee 20 and margin 10,
  // and the rate of the 2nd (1.25 USD per EUR).
  await setInstanceBilling(admin, { currency: "EUR" });
  await setClientPricing(admin, { clientId, monthlyFee: "20", marginPct: "10" });
  await db.execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-11-02', 1.25)`);
});
afterAll(() => closeDb());

// With those terms:
//   ai = 10 / 1.25 + 10 / 1.25 = 16, infra = 5 / 1.25 + 0 = 4,
//   commission = 16 * 5.5 % = 0.88, margin = (4 + 16 + 0.88) * 10 % = 2.088 -> 2.09,
//   total = 20 + 4 + 16 + 0.88 + 2.09 = 42.97.
const costs: CloseCosts = {
  days: [
    { day: "2026-11-02", aiUsd: "10", aiReconciled: true, infraUsd: "5" },
    { day: "2026-11-03", aiUsd: "10", aiReconciled: false, infraUsd: "0" },
  ],
  manual: null,
};

const breakdown: Breakdown = {
  byBot: [{ botId: "bot_1", amount: "12.000000000001" }],
  byModel: [{ model: "openai/gpt-4o-mini:free", amount: "12" }],
  byPurpose: [{ purpose: "chat", amount: "11" }, { purpose: "embedding", amount: "1" }],
};

// A getter: the client is created in beforeAll, after this line runs.
const request = {
  get clientId() {
    return clientId;
  },
  month: MONTH,
  costs,
  breakdown,
  now: NOW,
  by: "job",
} as const;
const rows = async () =>
  getDb().execute<{ revision: number; total: string }>(sql`select revision, total::text as total from bil_month_closes where client_id = ${clientId} and month = ${MONTH} order by revision`);
const refusedOn = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof InvalidInputError ? error.fields : error),
  );

describe("closeMonth", () => {
  it("freezes every rounded component, the terms read by the core and the breakdown of the month", async () => {
    expect(await closeMonth(request)).toEqual({ status: "closed", revision: 1 });
    expect(await latestClose(clientId, MONTH)).toMatchObject({
      clientId,
      month: MONTH,
      revision: 1,
      currency: "EUR",
      fee: "20.00",
      infra: "4.00",
      ai: "16.00",
      commission: "0.88",
      margin: "2.09",
      total: "42.97",
      feePct: "5.50",
      marginPct: "10.00",
      reconciledDays: 1,
      daysInMonth: 30,
      fxLastDay: "2026-11-02",
      breakdown,
      closedBy: "job",
      closedByUser: null,
    });
    expect((await latestClose(clientId, MONTH))?.closedAt).toBeInstanceOf(Date);
  });

  it("takes the price from the settings, the client's pricing and the stored rates, never from the request", async () => {
    // The instance currency, the client's fee and margin and the commission are the core's.
    await setInstanceBilling(admin, { currency: "USD", openrouterFeePct: "10" });
    await setClientPricing(admin, { clientId, monthlyFee: "30", marginPct: null });
    // USD, no conversion: ai 20, infra 5, commission 2, margin 0 (the instance default), total 30 + 5 + 20 + 2 = 57.
    expect(await closeMonth(request)).toEqual({ status: "closed", revision: 1 });
    expect(await latestClose(clientId, MONTH)).toMatchObject({
      currency: "USD",
      fee: "30.00",
      ai: "20.00",
      infra: "5.00",
      commission: "2.00",
      margin: "0.00",
      total: "57.00",
      feePct: "10.00",
      marginPct: "0.00",
      fxLastDay: null,
    });
  });

  it("refuses anything in the costs that would set the price", async () => {
    for (const extra of [{ fee: "0" }, { feePct: "0" }, { marginPct: "-100" }, { currency: "USD" }, { rates: [{ day: "2026-11-02", usdPerEur: "100" }] }, { periodEnd: "2026-11-30" }]) {
      expect(await refusedOn(closeMonth({ ...request, costs: { ...costs, ...extra } as never }))).toEqual({ costs: "invalid" });
    }
    expect(await refusedOn(closeMonth({ ...request, fee: "0" } as never))).toMatchObject({});
    expect(await rows()).toEqual([]);
  });

  it("writes nothing the second time, whatever the costs", async () => {
    await closeMonth(request);
    expect(await closeMonth({ ...request, costs: { days: [{ day: "2026-11-02", aiUsd: "99", aiReconciled: false, infraUsd: "0" }], manual: null } })).toEqual({ status: "exists" });
    expect(await rows()).toEqual([{ revision: 1, total: "42.97" }]);
  });

  it("writes one row when several calls arrive at once", async () => {
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => closeMonth(request)));
    expect(outcomes.filter((outcome) => outcome.status === "closed")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "exists")).toHaveLength(5);
    expect(await rows()).toHaveLength(1);
  });

  it("waits for a rate it does not have, writing nothing", async () => {
    await getDb().execute(sql`delete from bil_fx_rates`);
    expect(await closeMonth(request)).toEqual({ status: "no_rate" });
    expect(await rows()).toEqual([]);
    // A rate published after the month does not serve it.
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-12-01', 1.1)`);
    expect(await closeMonth(request)).toEqual({ status: "no_rate" });
  });

  it("closes a month with no cost as its fee", async () => {
    await getDb().execute(sql`delete from bil_fx_rates`);
    expect(await closeMonth({ ...request, costs: { days: [], manual: null }, breakdown: { byBot: [], byModel: [], byPurpose: [] } })).toEqual({ status: "closed", revision: 1 });
    expect(await latestClose(clientId, MONTH)).toMatchObject({ currency: "EUR", fee: "20.00", total: "20.00", fxLastDay: null, reconciledDays: 0 });
  });

  it("closes only a month that has ended, in UTC", async () => {
    const month = (now: string) => closeMonth({ ...request, now: new Date(now) });
    expect(await refusedOn(month("2026-11-15T10:00:00Z"))).toEqual({ month: "not_ended" });
    expect(await refusedOn(month("2026-11-30T23:59:59.999Z"))).toEqual({ month: "not_ended" });
    expect(await refusedOn(closeMonth({ ...request, now: undefined, month: `${new Date().toISOString().slice(0, 7)}-01`, costs: { days: [], manual: null } }))).toEqual({ month: "not_ended" });
    expect(await rows()).toEqual([]);
    expect(await month("2026-12-01T00:00:00Z")).toEqual({ status: "closed", revision: 1 });
  });

  it("refuses an amount that does not fit the columns with a code, writing nothing", async () => {
    // 10^13 EUR of cost: thirteen integer digits do not fit numeric(14, 2).
    const huge = { days: [{ day: "2026-11-03", aiUsd: "12500000000000", aiReconciled: false, infraUsd: "0" }], manual: null };
    expect(await refusedOn(closeMonth({ ...request, costs: huge }))).toEqual({ costs: "out_of_range" });
    // Beyond what the money module holds at all: the sum of two such days overflows, and the caller hears "invalid".
    const nines = "9".repeat(30);
    const absurd = { days: ["2026-11-03", "2026-11-04"].map((day) => ({ day, aiUsd: nines, aiReconciled: false, infraUsd: "0" })), manual: null };
    expect(await refusedOn(closeMonth({ ...request, costs: absurd }))).toEqual({ costs: "invalid" });
    expect(await rows()).toEqual([]);
  });

  it("refuses a bad month, a day outside it, malformed costs and a bad breakdown, writing nothing", async () => {
    await expect(closeMonth({ ...request, month: "2026-11-02" })).rejects.toThrow(InvalidInputError);
    await expect(closeMonth({ ...request, month: "2026-13-01" })).rejects.toThrow(InvalidInputError);
    expect(await refusedOn(closeMonth({ ...request, costs: { days: [{ day: "2026-12-01", aiUsd: "1", aiReconciled: false, infraUsd: "0" }], manual: null } }))).toEqual({ costs: "invalid" });
    expect(await refusedOn(closeMonth({ ...request, costs: { days: [{ day: "2026-11-02", aiUsd: "-1", aiReconciled: false, infraUsd: "0" }], manual: null } }))).toMatchObject({});
    expect(await refusedOn(closeMonth({ ...request, costs: { days: [], manual: { amount: "5", currency: "GBP" } } as never }))).toMatchObject({});
    for (const bad of [
      { ...breakdown, byBot: [{ botId: "bot_1", amount: "1e3" }] },
      { ...breakdown, byBot: [{ botId: "bad id", amount: "1" }] },
      { ...breakdown, byModel: [{ model: "a\nb", amount: "1" }] },
      { ...breakdown, byPurpose: [{ purpose: "Chat", amount: "1" }] },
      { ...breakdown, byBot: Array.from({ length: 501 }, (_, index) => ({ botId: `bot_${index}`, amount: "1" })) },
      { ...breakdown, extra: [] },
      { byBot: [] },
    ]) {
      await expect(closeMonth({ ...request, breakdown: bad as never })).rejects.toThrow(InvalidInputError);
    }
    expect(await rows()).toEqual([]);
  });
});

const measure = (cost: CloseCosts = costs) => async () => ({ costs: cost, breakdown });
const reclose = (cost: CloseCosts = costs, now: Date = NOW) => recloseMonthWith(admin, { clientId, month: MONTH }, measure(cost), now);

describe("recloseMonthWith", () => {
  it("appends revision 2 with the pricing in force, keeps revision 1, and audits the field name only", async () => {
    await closeMonth(request);
    // A fee of 30 instead of 20, set after the first close: total = 52.97.
    await setClientPricing(admin, { clientId, monthlyFee: "30", marginPct: "10" });
    expect(await reclose()).toEqual({ status: "closed", revision: 2 });
    expect(await rows()).toEqual([
      { revision: 1, total: "42.97" },
      { revision: 2, total: "52.97" },
    ]);
    expect(await latestClose(clientId, MONTH)).toMatchObject({ revision: 2, fee: "30.00", total: "52.97", closedBy: "admin", closedByUser: admin.userId });

    const audit = (await auditFor({ type: "billing.month_close", id: MONTH }, { limit: 10 })).items;
    expect(audit.map((entry) => ({ change: entry.change, clientId: entry.subject.clientId, actor: entry.actor.id }))).toEqual([
      { change: { action: "billing.month_reclose", fields: ["revision"] }, clientId, actor: admin.userId },
    ]);
    expect(JSON.stringify(audit)).not.toMatch(/52\.97|30\.00/);
  });

  it("gives each of several simultaneous corrections its own revision", async () => {
    await closeMonth(request);
    const outcomes = await Promise.all([1, 2, 3, 4].map(() => reclose()));
    expect(outcomes.map((outcome) => (outcome.status === "closed" ? outcome.revision : null)).toSorted()).toEqual([2, 3, 4, 5]);
    expect((await rows()).map((row) => row.revision)).toEqual([1, 2, 3, 4, 5]);
  });

  it("closes a month never closed as its revision 1, and the job then leaves it alone", async () => {
    expect(await reclose()).toEqual({ status: "closed", revision: 1 });
    // A first close, not a close made again.
    expect((await auditFor({ type: "billing.month_close", id: MONTH }, { limit: 10 })).items.map((entry) => entry.change)).toContainEqual({ action: "billing.month_close", fields: ["revision"] });
    expect(await closeMonth(request)).toEqual({ status: "exists" });
    expect(await rows()).toHaveLength(1);
  });

  it("keeps a correction and the job from writing the same revision when they race", async () => {
    const outcomes = await Promise.all([closeMonth(request), reclose()]);
    // Either order is right: the job first and the correction is revision 2, or the correction first and the job finds it.
    const closed = outcomes.filter((outcome) => outcome.status === "closed");
    expect((await rows()).map((row) => row.revision)).toEqual(closed.length === 2 ? [1, 2] : [1]);
    expect(closed.length === 2 || outcomes.some((outcome) => outcome.status === "exists")).toBe(true);
  });

  it("is for the admin, for a client that exists, for a month that ended and for a month with a rate", async () => {
    const scope: Scope = { kind: "client", userId: randomUUID(), clientId };
    await expect(recloseMonthWith(scope, { clientId, month: MONTH }, measure(), NOW)).rejects.toThrow(ForbiddenError);
    await expect(recloseMonthWith(admin, { clientId: randomUUID(), month: MONTH }, measure(), NOW)).rejects.toThrow(NotFoundError);
    await expect(recloseMonthWith(admin, { clientId, month: "2026-11-15" }, measure(), NOW)).rejects.toThrow(InvalidInputError);
    expect(await refusedOn(reclose(costs, new Date("2026-11-20T00:00:00Z")))).toEqual({ month: "not_ended" });
    await getDb().execute(sql`delete from bil_fx_rates`);
    expect(await reclose()).toEqual({ status: "no_rate" });
    expect(await rows()).toEqual([]);
    expect((await auditFor({ type: "billing.month_close", id: MONTH }, { limit: 10 })).items).toEqual([]);
  });

  it("refuses an amount that does not fit with a code", async () => {
    const huge = { days: [{ day: "2026-11-03", aiUsd: "12500000000000", aiReconciled: false, infraUsd: "0" }], manual: null };
    expect(await refusedOn(reclose(huge))).toEqual({ costs: "out_of_range" });
    expect(await rows()).toEqual([]);
  });
});

describe("latestClose", () => {
  it("is null for a month never closed, and the highest revision otherwise", async () => {
    expect(await latestClose(clientId, MONTH)).toBeNull();
    await closeMonth(request);
    await setClientPricing(admin, { clientId, monthlyFee: "30", marginPct: "10" });
    await recloseMonthWith(admin, { clientId, month: MONTH }, measure(), NOW);
    expect((await latestClose(clientId, MONTH))?.revision).toBe(2);
    expect(await latestClose(clientId, "2026-10-01")).toBeNull();
  });
});

const insert = (overrides: Record<string, string>) => {
  const values = {
    month: MONTH,
    fee: "1.00",
    infra: "1.00",
    ai: "1.00",
    commission: "1.00",
    margin: "1.00",
    total: "5.00",
    days_in_month: "30",
    closed_by: "job",
    closed_by_user: "null",
    ...overrides,
  };
  return getDb().execute(
    sql`insert into bil_month_closes (client_id, month, revision, currency, fee, infra, ai, commission, margin, total, fee_pct, margin_pct, reconciled_days, days_in_month, breakdown, closed_by, closed_by_user)
      values (${clientId}, ${values.month}::date, 1, 'EUR', ${values.fee}, ${values.infra}, ${values.ai}, ${values.commission}, ${values.margin}, ${values.total}, 5.5, 0, 0, ${values.days_in_month}::int, '{}'::jsonb, ${values.closed_by}, nullif(${values.closed_by_user}, 'null'))`,
  );
};

describe("bil_month_closes", () => {
  it("refuses a snapshot that does not add up, a month that is not day 1 and an author that does not match", async () => {
    const CHECK = { cause: { code: "23514" } };
    await expect(insert({ total: "5.01" })).rejects.toMatchObject(CHECK);
    await expect(insert({ month: "2026-11-02" })).rejects.toMatchObject(CHECK);
    await expect(insert({ closed_by: "admin" })).rejects.toMatchObject(CHECK); // an admin close names the admin
    await expect(insert({ days_in_month: "32" })).rejects.toMatchObject(CHECK);
    await insert({});
    await expect(insert({})).rejects.toMatchObject({ cause: { code: "23505" } }); // revision 1 exists
    expect(await rows()).toHaveLength(1);
  });

  it("is append-only in the database: an UPDATE and a DELETE fail, whoever runs them", async () => {
    await closeMonth(request);
    const REFUSED = { cause: { code: "23001" } };
    await expect(getDb().execute(sql`update bil_month_closes set total = total + 1`)).rejects.toMatchObject(REFUSED);
    await expect(getDb().execute(sql`update bil_month_closes set breakdown = '{}'::jsonb where client_id = ${clientId}`)).rejects.toMatchObject(REFUSED);
    await expect(getDb().execute(sql`delete from bil_month_closes where client_id = ${clientId}`)).rejects.toMatchObject(REFUSED);
    await expect(getDb().execute(sql`delete from bil_month_closes`)).rejects.toMatchObject(REFUSED);
    expect(await rows()).toEqual([{ revision: 1, total: "42.97" }]);
  });
});
