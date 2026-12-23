import { and, gte, inArray, lte, sql } from "drizzle-orm";

import { getClients, type Client } from "@/cores/clients";
import { dailyCost, type ClientInfraCost } from "@/cores/infra";
import { dailyCostByClient, type DailyCost } from "@/cores/models";
import { getDb } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { bilClientPricing, bilFxRates } from "../schema";
import type { StoredSettings } from "../settings";
import type { FxRate } from "./conversion";
import type { ClientCosts, Lifetime, PricingTerms } from "./month";

// What the composition reads, always for a whole list of clients at once: one query or one call per source,
// never one per client.

/** The most clients one call to `models` or `infra` takes. */
const BATCH = 500;
/** The most ids one call to `clients.getClients` takes. */
const CLIENTS_BATCH = 200;

export function batches<T>(items: readonly T[], size: number = BATCH): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size) result.push(items.slice(start, start + size));
  return result;
}

export const utcDay = (instant: Date): string => instant.toISOString().slice(0, 10);

export const lifetimeOf = ({ createdAt, status }: Client): Lifetime => ({ createdDay: utcDay(createdAt), archived: status === "archived" });

/** Of each client; an id the scope cannot see is absent. */
export async function loadLifetimes(scope: Scope, clientIds: readonly string[]): Promise<Map<string, Lifetime>> {
  const lifetimes = new Map<string, Lifetime>();
  for (const ids of batches(clientIds, CLIENTS_BATCH)) {
    for (const client of Object.values(await getClients(scope, { ids }))) lifetimes.set(client.id, lifetimeOf(client));
  }
  return lifetimes;
}

export interface Range {
  /** Both days included, `YYYY-MM-DD`. */
  from: string;
  to: string;
}

/** The AI and infrastructure costs of each client over the ranges, which must not overlap. Ids in lower case. */
export async function loadCosts(clientIds: readonly string[], ...ranges: Range[]): Promise<Map<string, ClientCosts>> {
  const costs = new Map<string, { ai: DailyCost[]; infra: ClientInfraCost }>(
    clientIds.map((clientId) => [clientId, { ai: [], infra: { clientId, source: "none" } }]),
  );
  for (const batch of batches(clientIds)) {
    for (const range of ranges) {
      const [ai, infra] = await Promise.all([dailyCostByClient({ ...range, clientIds: batch }), dailyCost({ ...range, clientIds: batch })]);
      for (const entry of infra) {
        const client = costs.get(entry.clientId);
        if (!client) continue;
        client.infra =
          entry.source === "railway" && client.infra.source === "railway" ? { ...entry, days: [...client.infra.days, ...entry.days] } : entry;
      }
      for (const day of ai) costs.get(day.clientId)?.ai.push(day);
    }
  }
  return costs;
}

/** What each client pays on top of its costs: its own fee and margin or the instance defaults. */
export async function loadPricing(clientIds: readonly string[], settings: StoredSettings): Promise<(clientId: string) => PricingTerms> {
  const rows = clientIds.length
    ? await getDb()
        .select({ clientId: bilClientPricing.clientId, monthlyFee: bilClientPricing.monthlyFee, marginPct: bilClientPricing.marginPct })
        .from(bilClientPricing)
        .where(inArray(bilClientPricing.clientId, [...clientIds]))
    : [];
  const own = new Map(rows.map((row) => [row.clientId, row]));
  return (clientId) => {
    const row = own.get(clientId);
    return {
      fee: row?.monthlyFee ?? settings.defaultMonthlyFee,
      marginPct: row?.marginPct ?? settings.defaultMarginPct,
      defaultFee: (row?.monthlyFee ?? null) === null,
      defaultMargin: (row?.marginPct ?? null) === null,
    };
  };
}

/**
 * The rates that conversions of days from `from` to `to` can use: those of the period and the last one before it
 * (a day without a rate takes the previous one). Not the whole table, which every conversion would walk through.
 */
export async function loadRates({ from, to }: Range): Promise<FxRate[]> {
  return getDb()
    .select({ day: bilFxRates.day, usdPerEur: bilFxRates.usdPerEur })
    .from(bilFxRates)
    .where(
      and(
        lte(bilFxRates.day, to),
        gte(bilFxRates.day, sql`coalesce((select max(day) from ${bilFxRates} where day <= ${from}::date), ${from}::date)`),
      ),
    );
}
