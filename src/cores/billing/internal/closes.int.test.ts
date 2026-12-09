import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { createClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import type { Breakdown } from "./breakdown";
import { closeMonth, latestClose, recloseMonthWith } from "./closes";
import type { FormulaInput } from "./formula";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const MONTH = "2026-11-01";

let clientId = "";

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
  clientId = (await createClient(admin, { name: `Close ${randomUUID().slice(0, 8)}` })).id;
});
beforeEach(async () => {
  await getDb().execute(sql`delete from bil_month_closes`);
  await getDb().execute(sql`delete from plt_audit_log where subject_type = 'billing.month_close'`);
});
afterAll(() => closeDb());

// A EUR month with the rate of the 2nd (1.25 USD per EUR):
//   ai = 10 / 1.25 + 10 / 1.25 = 16, infra = 5 / 1.25 + 0 = 4,
//   commission = 16 * 5.5 % = 0.88, margin = (4 + 16 + 0.88) * 10 % = 2.088 -> 2.09,
//   total = 20 + 4 + 16 + 0.88 + 2.09 = 42.97.
const inputs: FormulaInput = {
  currency: "EUR",
  periodEnd: "2026-11-30",
  days: [
    { day: "2026-11-02", aiUsd: "10", aiReconciled: true, infraUsd: "5" },
    { day: "2026-11-03", aiUsd: "10", aiReconciled: false, infraUsd: "0" },
  ],
  manual: null,
  fee: "20.00",
  marginPct: "10.00",
  feePct: "5.50",
  rates: [{ day: "2026-11-02", usdPerEur: "1.25" }],
};

const breakdown: Breakdown = {
  byBot: [{ botId: "bot_1", amount: "12.000000000001" }],
  byModel: [{ model: "openai/gpt-4o-mini:free", amount: "12" }],
  byPurpose: [{ purpose: "chat", amount: "11" }, { purpose: "embedding", amount: "1" }],
};

const rows = async () =>
  getDb().execute<{ revision: number; total: string }>(sql`select revision, total::text as total from bil_month_closes where client_id = ${clientId} and month = ${MONTH} order by revision`);

describe("closeMonth", () => {
  it("freezes every rounded component, the terms and the breakdown of the month", async () => {
    expect(await closeMonth({ clientId, month: MONTH, inputs, breakdown, by: "job" })).toEqual({ status: "closed", revision: 1 });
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

  it("writes nothing the second time, whatever the inputs", async () => {
    await closeMonth({ clientId, month: MONTH, inputs, breakdown, by: "job" });
    expect(await closeMonth({ clientId, month: MONTH, inputs: { ...inputs, fee: "999.00" }, breakdown, by: "job" })).toEqual({ status: "exists" });
    expect(await rows()).toEqual([{ revision: 1, total: "42.97" }]);
  });

  it("writes one row when several calls arrive at once", async () => {
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => closeMonth({ clientId, month: MONTH, inputs, breakdown, by: "job" })));
    expect(outcomes.filter((outcome) => outcome.status === "closed")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "exists")).toHaveLength(5);
    expect(await rows()).toHaveLength(1);
  });

  it("waits for a rate it does not have, writing nothing", async () => {
    expect(await closeMonth({ clientId, month: MONTH, inputs: { ...inputs, rates: [] }, breakdown, by: "job" })).toEqual({ status: "no_rate" });
    expect(await rows()).toEqual([]);
  });

  it("closes a month with no cost as its fee, and USD months with no rate at all", async () => {
    const usd: FormulaInput = { ...inputs, currency: "USD", rates: [], days: [], fee: "15", marginPct: "50" };
    expect(await closeMonth({ clientId, month: MONTH, inputs: usd, breakdown: { byBot: [], byModel: [], byPurpose: [] }, by: "job" })).toEqual({ status: "closed", revision: 1 });
    expect(await latestClose(clientId, MONTH)).toMatchObject({ currency: "USD", fee: "15.00", total: "15.00", fxLastDay: null, reconciledDays: 0 });
  });

  it("refuses a month that is not the first day, a day outside it and a bad breakdown, writing nothing", async () => {
    const request = { clientId, month: MONTH, inputs, breakdown, by: "job" } as const;
    await expect(closeMonth({ ...request, month: "2026-11-02" })).rejects.toThrow(InvalidInputError);
    await expect(closeMonth({ ...request, month: "2026-13-01" })).rejects.toThrow(InvalidInputError);
    await expect(closeMonth({ ...request, inputs: { ...inputs, days: [{ day: "2026-12-01", aiUsd: "1", aiReconciled: false, infraUsd: "0" }] } })).rejects.toThrow(InvalidInputError);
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

describe("recloseMonthWith", () => {
  it("appends revision 2, keeps revision 1, and audits the field name only", async () => {
    await closeMonth({ clientId, month: MONTH, inputs, breakdown, by: "job" });
    // A fee of 30 instead of 20: total = 52.97.
    expect(await recloseMonthWith(admin, { clientId, month: MONTH }, { ...inputs, fee: "30.00" }, breakdown)).toEqual({ status: "closed", revision: 2 });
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
    await closeMonth({ clientId, month: MONTH, inputs, breakdown, by: "job" });
    const outcomes = await Promise.all(
      ["31", "32", "33", "34"].map((fee) => recloseMonthWith(admin, { clientId, month: MONTH }, { ...inputs, fee }, breakdown)),
    );
    expect(outcomes.map((outcome) => (outcome.status === "closed" ? outcome.revision : null)).toSorted()).toEqual([2, 3, 4, 5]);
    expect((await rows()).map((row) => row.revision)).toEqual([1, 2, 3, 4, 5]);
  });

  it("closes a month never closed as its revision 1, and the job then leaves it alone", async () => {
    expect(await recloseMonthWith(admin, { clientId, month: MONTH }, inputs, breakdown)).toEqual({ status: "closed", revision: 1 });
    expect(await closeMonth({ clientId, month: MONTH, inputs, breakdown, by: "job" })).toEqual({ status: "exists" });
    expect(await rows()).toHaveLength(1);
  });

  it("keeps a correction and the job from writing the same revision when they race", async () => {
    const outcomes = await Promise.all([
      closeMonth({ clientId, month: MONTH, inputs, breakdown, by: "job" }),
      recloseMonthWith(admin, { clientId, month: MONTH }, { ...inputs, fee: "40.00" }, breakdown),
    ]);
    // Either order is right: the job first and the correction is revision 2, or the correction first and the job finds it.
    const closed = outcomes.filter((outcome) => outcome.status === "closed");
    expect((await rows()).map((row) => row.revision)).toEqual(closed.length === 2 ? [1, 2] : [1]);
    expect(closed.length === 2 || outcomes.some((outcome) => outcome.status === "exists")).toBe(true);
  });

  it("is for the admin, for a client that exists and for a month with a rate", async () => {
    const scope: Scope = { kind: "client", userId: randomUUID(), clientId };
    await expect(recloseMonthWith(scope, { clientId, month: MONTH }, inputs, breakdown)).rejects.toThrow(ForbiddenError);
    await expect(recloseMonthWith(admin, { clientId: randomUUID(), month: MONTH }, inputs, breakdown)).rejects.toThrow(NotFoundError);
    await expect(recloseMonthWith(admin, { clientId, month: "2026-11-15" }, inputs, breakdown)).rejects.toThrow(InvalidInputError);
    expect(await recloseMonthWith(admin, { clientId, month: MONTH }, { ...inputs, rates: [] }, breakdown)).toEqual({ status: "no_rate" });
    expect(await rows()).toEqual([]);
    expect((await auditFor({ type: "billing.month_close", id: MONTH }, { limit: 10 })).items).toEqual([]);
  });
});

describe("latestClose", () => {
  it("is null for a month never closed, and the highest revision otherwise", async () => {
    expect(await latestClose(clientId, MONTH)).toBeNull();
    await closeMonth({ clientId, month: MONTH, inputs, breakdown, by: "job" });
    await recloseMonthWith(admin, { clientId, month: MONTH }, { ...inputs, fee: "30.00" }, breakdown);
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
});
