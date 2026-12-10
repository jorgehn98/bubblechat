import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { vi } from "vitest";

import { createClient } from "@/cores/clients";
import { getDb } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { sum } from "@/platform/money";

// The database fixtures of the composed reads and the close job. Apart from `test-kit.ts` because they need Vitest.

export const admin: Scope = { kind: "admin", userId: randomUUID() };

/** Only `Date` is faked: the database driver keeps its real timers. */
export function setNow(instant: string): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(instant));
}

/** The clients these tests created, to take them out of every month afterwards. Never another test's. */
const created: string[] = [];

/**
 * Leaves no billing, infrastructure or close-event data behind, and takes the clients created here out of every month:
 * the files of a run share its database. The tests live in 2001, before any other test's client exists, so theirs are
 * never billed here and are left alone.
 */
export async function clearMoneyData(): Promise<void> {
  const db = getDb();
  // TRUNCATE does not fire the row trigger that keeps the closes append-only; DELETE would.
  await db.execute(sql`truncate bil_month_closes`);
  for (const table of ["bil_settings", "bil_client_pricing", "bil_fx_rates", "inf_client_links", "inf_client_sources", "inf_usage_daily", "inf_connection"]) {
    await db.execute(sql`delete from ${sql.identifier(table)}`);
  }
  await db.execute(sql`delete from inf_prices where measurement like 'T56_%'`);
  await db.execute(sql`delete from plt_events where code in ('billing.close_failed', 'billing.close_run_failed')`);
  for (const id of created.splice(0)) {
    for (const table of ["mdl_calls", "mdl_reconciled_days", "mdl_daily_actuals"]) await db.execute(sql`delete from ${sql.identifier(table)} where client_id = ${id}`);
    await db.execute(sql`update cli_clients set created_at = '2100-01-01' where id = ${id}::uuid`);
  }
}

/** A clean start, with the prices of the tests' own measurements. */
export async function resetMoneyData(): Promise<void> {
  await clearMoneyData();
  // 1 USD a unit, so the quantity of a day reads as its cost; the second has the 12 decimals of a real price.
  await getDb().execute(sql`insert into inf_prices (measurement, usd_per_unit, effective_from) values ('T56_UNIT', 1, '1970-01-01'), ('T56_FINE', 0.000462962963, '1970-01-01')`);
}

export async function newClient(createdAt = "2000-01-01T00:00:00Z"): Promise<string> {
  const { id } = await createClient(admin, { name: `Billing ${randomUUID().slice(0, 12)}` });
  await getDb().execute(sql`update cli_clients set created_at = ${createdAt}::timestamptz where id = ${id}::uuid`);
  created.push(id);
  return id;
}

/** Railway connected and read from `from`, with no word on up to when: what a month's coverage needs and a close does not accept. */
export async function connected(from = "2000-01-01"): Promise<void> {
  await getDb().execute(sql`insert into inf_connection (token_enc, workspace_id, synced_from) values ('x', 'ws', ${from}::date)`);
}

/** Railway connected, with its usage read from `from` (by default before any test's month) up to `through`. */
export async function synced(through: string, from = "2000-01-01"): Promise<void> {
  await getDb().execute(
    sql`insert into inf_connection (token_enc, workspace_id, synced_from, synced_through) values ('x', 'ws', ${from}::date, ${through}::date)
      on conflict (id) do update set synced_from = excluded.synced_from, synced_through = excluded.synced_through`,
  );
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

// What `models` stores, which `billing` reads through its two cost channels.

export interface SeededCall {
  botId?: string;
  model?: string;
  purpose?: "chat" | "analytics" | "embedding";
  keyMode?: "client" | "instance";
}

/** One model call at noon UTC; a null cost is one still pending. */
export async function aiCall(clientId: string, day: string, costUsd: string | null, call: SeededCall = {}): Promise<void> {
  const { botId = "bot_1", model = "vendor/model", purpose = "chat", keyMode = "client" } = call;
  await getDb().execute(
    sql`insert into mdl_calls (turn_id, step, at, client_id, bot_id, purpose, key_mode, model_requested, outcome, cost_state, cost_usd)
      values (gen_random_uuid(), 0, ${`${day}T12:00:00Z`}::timestamptz, ${clientId}, ${botId}, ${purpose}, ${keyMode}, ${model}, 'completed',
        ${costUsd === null ? "pending" : "known"}, ${costUsd})`,
  );
}

/** OpenRouter's real figure of a day by model; a pasted key knows only its total, under the model `*`. */
export async function aiFigure(clientId: string, day: string, models: Record<string, string>): Promise<void> {
  await getDb().execute(
    sql`insert into mdl_reconciled_days (client_id, day, source, status, actual_usd)
      values (${clientId}, ${day}::date, ${"*" in models ? "key_usage" : "activity"}, 'ok', ${sum(Object.values(models))})`,
  );
  for (const [model, usd] of Object.entries(models)) {
    await getDb().execute(sql`insert into mdl_daily_actuals (client_id, day, model, usage_usd) values (${clientId}, ${day}::date, ${model}, ${usd})`);
  }
}

/** The usual day of a client with its own key: one call, reconciled at the same figure. */
export async function aiDay(clientId: string, day: string, costUsd: string): Promise<void> {
  await aiCall(clientId, day, costUsd);
  await aiFigure(clientId, day, { "vendor/model": costUsd });
}
