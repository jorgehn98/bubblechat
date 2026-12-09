import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { vi } from "vitest";

import { createClient } from "@/cores/clients";
import { getDb } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { fakeAi } from "./test-kit";

// The database fixtures of the composed reads and the close job. Apart from `test-kit.ts` because they need Vitest.

export const admin: Scope = { kind: "admin", userId: randomUUID() };

/** Only `Date` is faked: the database driver keeps its real timers. */
export function setNow(instant: string): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(instant));
}

/** Leaves no billing, infrastructure or close-event data behind: the files of a run share its database. */
export async function clearMoneyData(): Promise<void> {
  const db = getDb();
  // TRUNCATE does not fire the row trigger that keeps the closes append-only; DELETE would.
  await db.execute(sql`truncate bil_month_closes`);
  for (const table of ["bil_settings", "bil_client_pricing", "bil_fx_rates", "inf_client_links", "inf_client_sources", "inf_usage_daily", "inf_connection"]) {
    await db.execute(sql`delete from ${sql.identifier(table)}`);
  }
  await db.execute(sql`delete from inf_prices where measurement like 'T56_%'`);
  await db.execute(sql`delete from plt_events where code = 'billing.close_failed'`);
  fakeAi.reset();
}

/** A clean start: no data, and every client of earlier tests out of every month, so a test only sees its own. */
export async function resetMoneyData(): Promise<void> {
  await clearMoneyData();
  const db = getDb();
  // 1 USD a unit, so the quantity of a day reads as its cost; the second has the 12 decimals of a real price.
  await db.execute(sql`insert into inf_prices (measurement, usd_per_unit, effective_from) values ('T56_UNIT', 1, '1970-01-01'), ('T56_FINE', 0.000462962963, '1970-01-01')`);
  await db.execute(sql`update cli_clients set created_at = '2100-01-01', archived_at = null, status = 'active'`);
}

export async function newClient(createdAt = "2025-01-01T00:00:00Z"): Promise<string> {
  const { id } = await createClient(admin, { name: `T56 ${randomUUID().slice(0, 12)}` });
  await getDb().execute(sql`update cli_clients set created_at = ${createdAt}::timestamptz where id = ${id}::uuid`);
  return id;
}

export async function rate(day: string, usdPerEur = "1.25"): Promise<void> {
  await getDb().execute(sql`insert into bil_fx_rates (day, usd_per_eur) values (${day}::date, ${usdPerEur})`);
}

export async function manualInfra(clientId: string, amount: string, currency: "EUR" | "USD" = "EUR"): Promise<void> {
  await getDb().execute(sql`insert into inf_client_sources (client_id, kind, manual_amount, manual_currency) values (${clientId}::uuid, 'manual', ${amount}, ${currency})`);
}

/** Links the client to a Railway project of its own. */
export async function railwayInfra(clientId: string): Promise<void> {
  await getDb().execute(sql`insert into inf_client_sources (client_id, kind) values (${clientId}::uuid, 'railway')`);
  await getDb().execute(sql`insert into inf_client_links (client_id, project_id) values (${clientId}::uuid, ${`proj-${clientId}`})`);
}

export async function usage(clientId: string, day: string, quantity: string, measurement = "T56_UNIT"): Promise<void> {
  await getDb().execute(
    sql`insert into inf_usage_daily (day, project_id, measurement, quantity) values (${day}::date, ${`proj-${clientId}`}, ${measurement}, ${quantity})`,
  );
}