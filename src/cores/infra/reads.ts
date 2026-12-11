import { asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "@/platform/db";
import { assertAdmin, parseInput, uuidListSchema, type Scope } from "@/platform/domain";

import { CONNECTION_ID } from "./internal/common";
import { daysBetween, isDay } from "./internal/days";
import { infClientLinks, infClientSources, infConnection, infPrices, infProjects, infProjectTokens, type ProjectService } from "./schema";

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
  /** A workspace is connected, or there is at least one project token. */
  connected: boolean;
  /** Null with project tokens. */
  workspaceId: string | null;
}

/** The oldest of the values, or null if any is null: what every token has reached. */
function oldest<T extends string | number>(values: Array<T | null>): T | null {
  let min: T | null = null;
  for (const value of values) {
    if (value === null) return null;
    if (min === null || value < min) min = value;
  }
  return min;
}

async function loadLastSync(): Promise<{ connected: boolean; workspaceId: string | null; sync: LastSync }> {
  const db = getDb();
  const [row] = await db.select().from(infConnection).where(eq(infConnection.id, CONNECTION_ID));
  // The row holds the token: only these columns leave this function.
  if (row) {
    return { connected: true, workspaceId: row.workspaceId, sync: { at: row.lastSyncAt, through: row.syncedThrough, status: row.status, errorCode: row.lastErrorCode } };
  }
  // With project tokens the instance stands where its most behind token stands, and has failed if any has (INF-D10).
  const tokens = await db
    .select({ at: infProjectTokens.lastSyncAt, through: infProjectTokens.syncedThrough, status: infProjectTokens.status, errorCode: infProjectTokens.lastErrorCode })
    .from(infProjectTokens)
    .orderBy(infProjectTokens.projectId);
  if (tokens.length === 0) return { connected: false, workspaceId: null, sync: { at: null, through: null, status: null, errorCode: null } };
  const failed = tokens.find((token) => token.status === "failed");
  const at = oldest(tokens.map((token) => token.at?.getTime() ?? null));
  return {
    connected: true,
    workspaceId: null,
    sync: {
      at: at === null ? null : new Date(at),
      through: oldest(tokens.map((token) => token.through)),
      status: failed ? "failed" : "ready",
      errorCode: failed?.errorCode ?? null,
    },
  };
}

/**
 * Whether Railway is connected, to which workspace and how the sync stands. With project tokens instead, `workspaceId`
 * is null and the sync is that of the most behind token, `failed` if any is (INF-D10). Never a token, not even
 * encrypted. Admin only.
 */
export async function connection(scope: Scope): Promise<ConnectionView> {
  assertAdmin(scope);
  const { connected, workspaceId, sync } = await loadLastSync();
  return { connected, workspaceId, ...sync };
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

export interface ProjectTokenView {
  projectId: string;
  environmentId: string;
  /** The environment's name, read when the token was checked; null when Railway did not give it (INF-D11). */
  environmentName: string | null;
  /** The cached project's name; the id when Railway would not tell it to the token (INF-D10). */
  name: string;
  status: "ready" | "failed";
  /** The code of the failure while the status is `failed`. */
  errorCode: string | null;
  /** The last day stored (UTC, `YYYY-MM-DD`); null before the first. */
  through: string | null;
  /** When the last day was stored. */
  at: Date | null;
}

/** The project tokens, by project name, with how each one's sync stands. Never a token, not even encrypted. Admin only. */
export async function projectTokens(scope: Scope): Promise<ProjectTokenView[]> {
  assertAdmin(scope);
  const rows = await getDb()
    .select({
      projectId: infProjectTokens.projectId,
      environmentId: infProjectTokens.environmentId,
      environmentName: infProjectTokens.environmentName,
      name: infProjects.name,
      status: infProjectTokens.status,
      errorCode: infProjectTokens.lastErrorCode,
      through: infProjectTokens.syncedThrough,
      at: infProjectTokens.lastSyncAt,
    })
    .from(infProjectTokens)
    .leftJoin(infProjects, eq(infProjects.projectId, infProjectTokens.projectId))
    .orderBy(asc(infProjects.name), asc(infProjectTokens.projectId));
  return rows.map((row) => ({ ...row, name: row.name ?? row.projectId }));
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
 * returned has been read after it ended. With project tokens, the last day every token of a linked project has stored:
 * a token nobody is billed for holds no one back, and one that is behind holds back every Railway client (INF-D10).
 */
export async function syncedThrough(): Promise<string | null> {
  const db = getDb();
  const [row] = await db.select({ day: infConnection.syncedThrough }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID));
  if (row) return row.day;
  const [tokens] = await db.execute<{ day: string | null }>(sql`
    select case when bool_or(synced_through is null) then null else min(synced_through)::text end as day
    from inf_project_tokens where project_id in (select project_id from inf_client_links)`);
  return tokens?.day ?? null;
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
       * The first day from which the connection has read every day (`synced_from`): a month that starts before it is
       * unknown, not 0, whatever an earlier connection left stored. Null without a connection or before its first sync.
       * With project tokens, the latest such day among the client's projects, null if any has no token (INF-D10).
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
  const [sourceRows, linkedRows, [coverage], tokenCoverage, costRows] = await Promise.all([
    db.select().from(infClientSources).where(inArray(infClientSources.clientId, clientIds)),
    db.selectDistinct({ clientId: infClientLinks.clientId }).from(infClientLinks).where(inArray(infClientLinks.clientId, clientIds)),
    db.select({ from: infConnection.syncedFrom }).from(infConnection).where(eq(infConnection.id, CONNECTION_ID)),
    // With project tokens a client is covered from the latest start among its linked projects; a project without a token
    // was never read, and leaves the client uncovered (INF-D10).
    db.execute<{ client_id: string; covered_from: string | null }>(sql`
      select l.client_id, case when bool_or(t.synced_from is null) then null else max(t.synced_from)::text end as covered_from
      from inf_client_links l left join inf_project_tokens t on t.project_id = l.project_id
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
  const linked = new Set(linkedRows.map((row) => row.clientId));
  const kindOf = new Map(sourceRows.map((row) => [row.clientId, row]));
  const tokenFrom = new Map([...tokenCoverage].map((row) => [row.client_id, row.covered_from]));
  return clientIds.map((clientId): ClientInfraCost => {
    const source = kindOf.get(clientId);
    // A client half set up has no cost yet, which is not a cost of 0.
    if (!source || (source.kind === "railway" && !linked.has(clientId))) return { clientId, source: "none" };
    if (source.kind === "manual" && source.manualAmount !== null && source.manualCurrency !== null) {
      return { clientId, source: "manual", amount: source.manualAmount, currency: source.manualCurrency };
    }
    const days = (byClient.get(clientId) ?? []).map((row) => ({ day: row.day, usd: row.usd }));
    return { clientId, source: "railway", coveredFrom: coverage ? coverage.from : (tokenFrom.get(clientId) ?? null), days };
  });
}
