import { asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { assertAdmin, parseInput, uuidListSchema, type Scope } from "@/platform/domain";

import { CONNECTION_ID } from "./internal/common";
import { daysBetween, isDay } from "./internal/days";
import { infClientLinks, infClientSources, infConnection, infPrices, infProjects, type ProjectService } from "./schema";

export interface LastSync {
  /** When the last day was stored; null if none was yet. */
  at: Date | null;
  /** The last day stored (UTC, `YYYY-MM-DD`); the next pass starts at it. */
  through: string | null;
  status: "ready" | "failed" | null;
  /** The code of the failure while the status is `failed`. */
  errorCode: string | null;
}

export interface ConnectionView extends LastSync {
  connected: boolean;
  workspaceId: string | null;
}

async function loadLastSync(): Promise<{ workspaceId: string | null; sync: LastSync }> {
  const [row] = await getDb().select().from(infConnection).where(eq(infConnection.id, CONNECTION_ID));
  // The row holds the token: only these columns leave this function.
  return {
    workspaceId: row?.workspaceId ?? null,
    sync: { at: row?.lastSyncAt ?? null, through: row?.syncedThrough ?? null, status: row?.status ?? null, errorCode: row?.lastErrorCode ?? null },
  };
}

/** Whether Railway is connected, to which workspace and how the sync stands. Never the token, not even encrypted. Admin only. */
export async function connection(scope: Scope): Promise<ConnectionView> {
  assertAdmin(scope);
  const { workspaceId, sync } = await loadLastSync();
  return { connected: workspaceId !== null, workspaceId, ...sync };
}

/** How the sync stands: the same as `connection` without the workspace. Admin only. */
export async function lastSync(scope: Scope): Promise<LastSync> {
  assertAdmin(scope);
  return (await loadLastSync()).sync;
}

export interface ProjectView {
  projectId: string;
  name: string;
  deleted: boolean;
  services: ProjectService[];
  refreshedAt: Date;
}

/** The cached projects and services of the workspace, by name, for the admin to choose from. Admin only. */
export async function projects(scope: Scope): Promise<ProjectView[]> {
  assertAdmin(scope);
  return getDb().select().from(infProjects).orderBy(asc(infProjects.name), asc(infProjects.projectId));
}

export interface ClientSourceView {
  clientId: string;
  kind: "railway" | "manual";
  /** A decimal text with 2 decimals; `manual` only. */
  manualAmount: string | null;
  manualCurrency: "EUR" | "USD" | null;
  links: Array<{ projectId: string; serviceId: string }>;
}

/** The source of each client that has one, with its links (`serviceId` `''`: the whole project). Admin only. */
export async function sources(scope: Scope): Promise<ClientSourceView[]> {
  assertAdmin(scope);
  const db = getDb();
  const [rows, links] = await Promise.all([
    db.select().from(infClientSources).orderBy(asc(infClientSources.clientId)),
    db.select().from(infClientLinks).orderBy(asc(infClientLinks.projectId), asc(infClientLinks.serviceId)),
  ]);
  return rows.map((row) => ({
    clientId: row.clientId,
    kind: row.kind,
    manualAmount: row.manualAmount,
    manualCurrency: row.manualCurrency,
    links: links.filter((link) => link.clientId === row.clientId).map(({ projectId, serviceId }) => ({ projectId, serviceId })),
  }));
}

export interface PriceView {
  measurement: string;
  /** USD per unit, a decimal text with 12 decimals. */
  usdPerUnit: string;
  /** From this UTC day on (`YYYY-MM-DD`), until the next one of the measurement. */
  effectiveFrom: string;
}

/** Every price with its date, by measurement and date. Admin only. */
export async function priceTable(scope: Scope): Promise<PriceView[]> {
  assertAdmin(scope);
  return getDb().select().from(infPrices).orderBy(asc(infPrices.measurement), asc(infPrices.effectiveFrom));
}

/**
 * The last UTC day a sync stored, for `billing` alone and without a `Scope`, like `dailyCost`; null when Railway is
 * not connected or never synced. A pass asks again for the day before it (INF-D6), so every day before the one
 * returned has been read after it ended.
 */
export async function syncedThrough(): Promise<string | null> {
  const [row] = await getDb().select({ day: infConnection.syncedThrough }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID));
  return row?.day ?? null;
}

// ---------------------------------------------------------------- dailyCost

const MAX_CLIENTS = 500;
const MAX_DAYS = 366;

const dailyCostSchema = z
  .strictObject({
    from: z.string("invalid").refine(isDay, "invalid"),
    to: z.string("invalid").refine(isDay, "invalid"),
    clientIds: uuidListSchema(MAX_CLIENTS),
  })
  .refine((range) => range.from <= range.to && daysBetween(range.from, range.to) < MAX_DAYS, { path: ["to"], message: "invalid" });

export interface DailyCostInput {
  /** The first and last UTC day, `YYYY-MM-DD`, both included; at most 366 days. */
  from: string;
  to: string;
  clientIds: string[];
}

export type ClientInfraCost =
  /** No source, or the source is Railway with nothing linked yet: the infrastructure of the client is not known, and it is not 0. */
  | { clientId: string; source: "none" }
  /** An amount a month, to count whole in the month, in its own currency. */
  | { clientId: string; source: "manual"; amount: string; currency: "EUR" | "USD" }
  | {
      clientId: string;
      source: "railway";
      /**
       * The first day the usage of this client is known from: the earlier of the first day a sync asked for and the
       * first day with usage of what it has linked (which an earlier connection may have read). A month that starts
       * before it is unknown, not 0. Null when nothing was ever read.
       */
      coveredFrom: string | null;
      /** The days with usage, oldest first; a day without any is not listed and costs 0. */
      days: Array<{
        day: string;
        /** USD, a decimal text with 12 decimals (what `platform/money` takes); null when a measurement used that day has no price in force: the day is "unpriced", never 0. */
        usd: string | null;
      }>;
    };

/**
 * The infrastructure cost of each client, for `billing` alone: it takes no `Scope` because the composer checks the
 * scope first and hands the client only its total (the same rule as `models.dailyCostByClient`). One entry per
 * requested client, in the order asked. For `railway`, each day's quantities times the price in force that day, summed
 * in the database as exact numbers and returned as text; a project linked whole counts every row of the project, one
 * linked by service only that service's. Money is never a `number`.
 */
export async function dailyCost(input: DailyCostInput): Promise<ClientInfraCost[]> {
  const { from, to, clientIds } = parseInput(dailyCostSchema, input);
  if (clientIds.length === 0) return [];
  const db = getDb();
  const ids = sql.join(clientIds.map((clientId) => sql`${clientId}::uuid`), sql`, `);
  const [sourceRows, linkedRows, costRows] = await Promise.all([
    db.select().from(infClientSources).where(inArray(infClientSources.clientId, clientIds)),
    // The clients with something linked, and since when its usage is known. `least` ignores a null.
    db.execute<{ client_id: string; covered_from: string | null }>(sql`
      select l.client_id, least(min(u.day), (select synced_from from inf_connection where id = ${CONNECTION_ID}))::text as covered_from
      from inf_client_links l
      left join inf_usage_daily u on u.project_id = l.project_id and (l.service_id = '' or l.service_id = u.service_id)
      where l.client_id in (${ids})
      group by l.client_id`),
    db.execute<{ client_id: string; day: string; usd: string | null }>(sql`
      select l.client_id, u.day::text as day,
        case when bool_or(p.usd_per_unit is null) then null else round(sum(u.quantity * p.usd_per_unit), 12)::text end as usd
      from inf_client_sources s
      join inf_client_links l on l.client_id = s.client_id
      join inf_usage_daily u on u.project_id = l.project_id and (l.service_id = '' or l.service_id = u.service_id)
      left join lateral (
        select pr.usd_per_unit from inf_prices pr
        where pr.measurement = u.measurement and pr.effective_from <= u.day
        order by pr.effective_from desc limit 1
      ) p on true
      where s.kind = 'railway' and s.client_id in (${ids}) and u.day between ${from}::date and ${to}::date
      group by l.client_id, u.day
      order by l.client_id, u.day`),
  ]);
  const byClient = Map.groupBy(costRows, (row) => row.client_id);
  const linked = new Map(linkedRows.map((row) => [row.client_id, row.covered_from]));
  const kindOf = new Map(sourceRows.map((row) => [row.clientId, row]));
  return clientIds.map((clientId): ClientInfraCost => {
    const source = kindOf.get(clientId);
    // A client half set up has no cost yet, which is not a cost of 0.
    if (!source || (source.kind === "railway" && !linked.has(clientId))) return { clientId, source: "none" };
    if (source.kind === "manual" && source.manualAmount !== null && source.manualCurrency !== null) {
      return { clientId, source: "manual", amount: source.manualAmount, currency: source.manualCurrency };
    }
    const days = (byClient.get(clientId) ?? []).map((row) => ({ day: row.day, usd: row.usd }));
    return { clientId, source: "railway", coveredFrom: linked.get(clientId) ?? null, days };
  });
}
