import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { createClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import { clientPricing, instanceBilling, setClientPricing, setInstanceBilling } from ".";
import { loadClientPricing } from "./settings";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const clientScope = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

let clientId = "";

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
  clientId = (await createClient(admin, { name: `Billing ${randomUUID().slice(0, 8)}` })).id;
});
beforeEach(async () => {
  const db = getDb();
  await db.execute(sql`delete from bil_settings`);
  await db.execute(sql`delete from bil_client_pricing`);
  await db.execute(sql`delete from bil_fx_rates`);
  await db.execute(sql`delete from plt_audit_log where subject_type like 'billing.%'`);
});
afterAll(() => closeDb());

const settingsAudit = async () => (await auditFor({ type: "billing.settings", id: "1" }, { limit: 50 })).items.map((entry) => entry.change).toReversed();
const pricingAudit = async () => (await auditFor({ type: "billing.client_pricing", id: clientId }, { limit: 50 })).items.map((entry) => entry.change).toReversed();
const fieldsOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof InvalidInputError ? error.fields : error),
  );

describe("instance billing settings", () => {
  it("reads the defaults while nothing was saved", async () => {
    expect(await instanceBilling(admin)).toEqual({
      currency: "EUR",
      openrouterFeePct: "5.50",
      defaultMonthlyFee: "0.00",
      defaultMarginPct: "0.00",
      taxes: "excluded",
      lastFx: null,
      updatedAt: null,
    });
  });

  it("saves normalised values and audits the names of what changed, never the values", async () => {
    await setInstanceBilling(admin, { currency: "USD", openrouterFeePct: "7.25", defaultMonthlyFee: "49.9", defaultMarginPct: "-12.5", taxes: "included" });
    expect(await instanceBilling(admin)).toMatchObject({
      currency: "USD",
      openrouterFeePct: "7.25",
      defaultMonthlyFee: "49.90",
      defaultMarginPct: "-12.50",
      taxes: "included",
    });
    expect((await instanceBilling(admin)).updatedAt).toBeInstanceOf(Date);

    // Same values again, and an empty patch: nothing changes, nothing is recorded.
    await setInstanceBilling(admin, { currency: "USD", openrouterFeePct: "7.25", defaultMonthlyFee: "49.90" });
    await setInstanceBilling(admin, {});
    // Only one field changes: only it is named.
    await setInstanceBilling(admin, { taxes: "excluded", currency: "USD" });

    const audit = await settingsAudit();
    expect(audit).toEqual([
      { action: "billing.settings_update", fields: ["currency", "openrouterFeePct", "defaultMonthlyFee", "defaultMarginPct", "taxes"] },
      { action: "billing.settings_update", fields: ["taxes"] },
    ]);
    expect(JSON.stringify(audit)).not.toMatch(/7\.25|49\.9|12\.5/);
  });

  it("creates no row when nothing changes: an empty patch, or the defaults again", async () => {
    await setInstanceBilling(admin, {});
    await setInstanceBilling(admin, { currency: "EUR", openrouterFeePct: "5.5", defaultMonthlyFee: "0", defaultMarginPct: "0.00", taxes: "excluded" });
    expect(await getDb().execute(sql`select 1 from bil_settings`)).toHaveLength(0);
    expect((await instanceBilling(admin)).updatedAt).toBeNull();
    expect(await settingsAudit()).toEqual([]);
    // The first real change creates it, and names only what changed.
    await setInstanceBilling(admin, { currency: "EUR", taxes: "included" });
    expect(await getDb().execute(sql`select 1 from bil_settings`)).toHaveLength(1);
    expect(await settingsAudit()).toEqual([{ action: "billing.settings_update", fields: ["taxes"] }]);
  });

  it("changes the currency without converting any amount", async () => {
    await setInstanceBilling(admin, { defaultMonthlyFee: "100" });
    await setInstanceBilling(admin, { currency: "USD" });
    expect(await instanceBilling(admin)).toMatchObject({ currency: "USD", defaultMonthlyFee: "100.00" });
  });

  it("accepts the limits and refuses what is outside them, on the field", async () => {
    await setInstanceBilling(admin, { openrouterFeePct: "0", defaultMarginPct: "-100", defaultMonthlyFee: "0" });
    await setInstanceBilling(admin, { openrouterFeePct: "100", defaultMarginPct: "1000", defaultMonthlyFee: "1000000" });
    expect(await instanceBilling(admin)).toMatchObject({ openrouterFeePct: "100.00", defaultMarginPct: "1000.00", defaultMonthlyFee: "1000000.00" });

    const cases: Array<[Record<string, unknown>, Record<string, string>]> = [
      [{ openrouterFeePct: "100.01" }, { openrouterFeePct: "out_of_range" }],
      [{ openrouterFeePct: "-0.01" }, { openrouterFeePct: "out_of_range" }],
      [{ openrouterFeePct: "5.555" }, { openrouterFeePct: "invalid" }],
      [{ openrouterFeePct: "5.500" }, { openrouterFeePct: "invalid" }], // 3 written decimals, even if the last is a zero
      [{ openrouterFeePct: "5,5" }, { openrouterFeePct: "invalid" }],
      [{ openrouterFeePct: "abc" }, { openrouterFeePct: "invalid" }],
      [{ openrouterFeePct: "1e1" }, { openrouterFeePct: "invalid" }],
      [{ openrouterFeePct: " 5" }, { openrouterFeePct: "invalid" }],
      [{ openrouterFeePct: "" }, { openrouterFeePct: "invalid" }],
      [{ openrouterFeePct: 5.5 }, { openrouterFeePct: "invalid" }],
      [{ openrouterFeePct: null }, { openrouterFeePct: "invalid" }],
      [{ defaultMarginPct: "-100.01" }, { defaultMarginPct: "out_of_range" }],
      [{ defaultMarginPct: "1000.01" }, { defaultMarginPct: "out_of_range" }],
      [{ defaultMonthlyFee: "-0.01" }, { defaultMonthlyFee: "out_of_range" }],
      [{ defaultMonthlyFee: "1000000.01" }, { defaultMonthlyFee: "out_of_range" }],
      [{ defaultMonthlyFee: "9".repeat(80) }, { defaultMonthlyFee: "invalid" }],
      [{ currency: "GBP" }, { currency: "invalid" }],
      [{ currency: "eur" }, { currency: "invalid" }],
      [{ taxes: "maybe" }, { taxes: "invalid" }],
      [{ unknown: "x" }, { input: "invalid" }],
      [{ currency: "GBP", defaultMonthlyFee: "-1" }, { currency: "invalid", defaultMonthlyFee: "out_of_range" }],
    ];
    for (const [patch, fields] of cases) expect(await fieldsOf(setInstanceBilling(admin, patch as never))).toEqual(fields);
    // A refused patch writes nothing.
    expect(await instanceBilling(admin)).toMatchObject({ openrouterFeePct: "100.00", currency: "EUR" });
    expect(await settingsAudit()).toHaveLength(2);
  });

  it("shows the latest stored exchange rate", async () => {
    await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values ('2026-12-07', 1.0846), ('2026-12-08', 1.09)`);
    expect((await instanceBilling(admin)).lastFx).toEqual({ day: "2026-12-08", usdPerEur: "1.0900" });
  });

  it("is for the admin only", async () => {
    const scope = clientScope(clientId);
    await expect(instanceBilling(scope)).rejects.toThrow(ForbiddenError);
    await expect(setInstanceBilling(scope, { currency: "USD" })).rejects.toThrow(ForbiddenError);
    await expect(clientPricing(scope, { clientId })).rejects.toThrow(ForbiddenError);
    await expect(setClientPricing(scope, { clientId, monthlyFee: "1", marginPct: null })).rejects.toThrow(ForbiddenError);
    expect(await settingsAudit()).toEqual([]);
  });
});

describe("client pricing", () => {
  it("falls back to the instance defaults, and follows them while the client has none of its own", async () => {
    expect(await clientPricing(admin, { clientId })).toEqual({
      monthlyFee: null,
      marginPct: null,
      effectiveMonthlyFee: "0.00",
      effectiveMarginPct: "0.00",
      updatedAt: null,
    });
    await setInstanceBilling(admin, { defaultMonthlyFee: "30", defaultMarginPct: "20" });
    expect(await clientPricing(admin, { clientId })).toMatchObject({ monthlyFee: null, effectiveMonthlyFee: "30.00", effectiveMarginPct: "20.00" });
  });

  it("derives the effective pricing from the settings it is given, not from a second read", async () => {
    await setInstanceBilling(admin, { defaultMonthlyFee: "30", defaultMarginPct: "20" });
    const given = { currency: "USD" as const, openrouterFeePct: "5.50", defaultMonthlyFee: "77.00", defaultMarginPct: "-3.00", taxes: "excluded" as const };
    expect(await loadClientPricing(clientId, getDb(), given)).toMatchObject({ monthlyFee: null, effectiveMonthlyFee: "77.00", effectiveMarginPct: "-3.00" });
    await setClientPricing(admin, { clientId, monthlyFee: "5", marginPct: null });
    expect(await loadClientPricing(clientId, getDb(), given)).toMatchObject({ effectiveMonthlyFee: "5.00", effectiveMarginPct: "-3.00" });
    expect(await loadClientPricing(clientId)).toMatchObject({ effectiveMonthlyFee: "5.00", effectiveMarginPct: "20.00" });
  });

  it("stores the client's own fee and margin, normalised, and a null field keeps following the default", async () => {
    await setInstanceBilling(admin, { defaultMonthlyFee: "30", defaultMarginPct: "20" });
    await setClientPricing(admin, { clientId, monthlyFee: "99.5", marginPct: null });
    expect(await clientPricing(admin, { clientId })).toMatchObject({ monthlyFee: "99.50", marginPct: null, effectiveMonthlyFee: "99.50", effectiveMarginPct: "20.00" });
    await setClientPricing(admin, { clientId, monthlyFee: "99.50", marginPct: "-5" });
    expect(await clientPricing(admin, { clientId })).toMatchObject({ monthlyFee: "99.50", marginPct: "-5.00", effectiveMarginPct: "-5.00" });
    // A fee of zero is an own value, not "the default".
    await setClientPricing(admin, { clientId, monthlyFee: "0", marginPct: "-5" });
    expect(await clientPricing(admin, { clientId })).toMatchObject({ monthlyFee: "0.00", effectiveMonthlyFee: "0.00" });
  });

  it("drops the row when both fields go back to the default", async () => {
    await setClientPricing(admin, { clientId, monthlyFee: "10", marginPct: "10" });
    await setClientPricing(admin, { clientId, monthlyFee: null, marginPct: null });
    const rows = await getDb().execute(sql`select 1 from bil_client_pricing where client_id = ${clientId}`);
    expect(rows).toHaveLength(0);
    expect(await clientPricing(admin, { clientId })).toMatchObject({ monthlyFee: null, marginPct: null, updatedAt: null });
  });

  it("audits the names of what changed and nothing when nothing did", async () => {
    await setClientPricing(admin, { clientId, monthlyFee: null, marginPct: null }); // nothing stored, nothing to change
    await setClientPricing(admin, { clientId, monthlyFee: "123.45", marginPct: "33" });
    await setClientPricing(admin, { clientId, monthlyFee: "123.45", marginPct: "33.00" }); // same values, written differently
    await setClientPricing(admin, { clientId, monthlyFee: "123.45", marginPct: "10" });
    await setClientPricing(admin, { clientId, monthlyFee: null, marginPct: null });
    const audit = await pricingAudit();
    expect(audit).toEqual([
      { action: "billing.pricing_update", fields: ["monthlyFee", "marginPct"] },
      { action: "billing.pricing_update", fields: ["marginPct"] },
      { action: "billing.pricing_update", fields: ["monthlyFee", "marginPct"] },
    ]);
    expect(JSON.stringify(audit)).not.toMatch(/123|33/);
    const entries = (await auditFor({ type: "billing.client_pricing", id: clientId }, { limit: 5 })).items;
    expect(entries.every((entry) => entry.subject.clientId === clientId)).toBe(true);
  });

  it("validates each field on the field, and writes nothing when one is wrong", async () => {
    expect(await fieldsOf(setClientPricing(admin, { clientId, monthlyFee: "-1", marginPct: "2000" }))).toEqual({ monthlyFee: "out_of_range", marginPct: "out_of_range" });
    expect(await fieldsOf(setClientPricing(admin, { clientId, monthlyFee: "1.234", marginPct: "x" }))).toEqual({ monthlyFee: "invalid", marginPct: "invalid" });
    expect(await fieldsOf(setClientPricing(admin, { clientId, monthlyFee: 5 as never, marginPct: null }))).toEqual({ monthlyFee: "invalid" });
    expect(await fieldsOf(setClientPricing(admin, { clientId, monthlyFee: "1" } as never))).toEqual({ marginPct: "invalid" });
    expect(await pricingAudit()).toEqual([]);
    expect(await clientPricing(admin, { clientId })).toMatchObject({ monthlyFee: null });
  });

  it("answers a client that does not exist, or a malformed id, as not found", async () => {
    for (const unknown of [randomUUID(), "not-a-uuid", ""]) {
      await expect(setClientPricing(admin, { clientId: unknown, monthlyFee: "1", marginPct: null })).rejects.toThrow(NotFoundError);
      await expect(clientPricing(admin, { clientId: unknown })).rejects.toThrow(NotFoundError);
    }
    const rows = await getDb().execute(sql`select 1 from bil_client_pricing`);
    expect(rows).toHaveLength(0);
  });
});
