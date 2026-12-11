import { sql } from "drizzle-orm";
import { boolean, check, date, index, jsonb, numeric, pgTable, primaryKey, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** A service of a cached project. A deleted one stays, marked, because its past usage can still be linked (INF-D4). */
export interface ProjectService {
  id: string;
  name: string;
  deleted: boolean;
}

// One row, id 1: the connection to Railway. Disconnecting deletes it (INF-D2).
export const infConnection = pgTable(
  "inf_connection",
  {
    id: smallint("id").primaryKey().default(1),
    /** The token, encrypted with AAD `inf_connection:1:token`. No read returns it, encrypted or not. */
    tokenEnc: text("token_enc").notNull(),
    workspaceId: text("workspace_id").notNull(),
    status: text("status", { enum: ["ready", "failed"] }).notNull().default("ready"),
    /** The first day a sync of this workspace stored: Railway was never asked about an earlier one (INF-D8). */
    syncedFrom: date("synced_from", { mode: "string" }),
    /** The last day whose usage was stored by a sync; the next pass starts at it, included (INF-D6). */
    syncedThrough: date("synced_through", { mode: "string" }),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastErrorCode: text("last_error_code"),
    /** The unknown measurements already reported with an event, at most 50: each is told once, for as long as the connection lasts (INF-D3). */
    reportedMeasurements: text("reported_measurements").array().notNull().default(sql`'{}'::text[]`),
    // The admin's user id, with no foreign key (as tol_mcp_servers.created_by).
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("inf_connection_id_check", sql`${table.id} = 1`),
    check("inf_connection_status_check", sql`${table.status} in ('ready', 'failed')`),
  ],
);

// One row per project token, the alternative to the connection: each reads the usage of its own project (INF-D10). The
// two never coexist. The sync columns mean what they mean in inf_connection, for this project alone.
export const infProjectTokens = pgTable(
  "inf_project_tokens",
  {
    projectId: text("project_id").primaryKey(),
    /** The environment the token was created in: a project token belongs to one. */
    environmentId: text("environment_id").notNull(),
    /** That environment's name as Railway gave it when the token was checked; null when it would not (the id is shown). */
    environmentName: text("environment_name"),
    /** The token, encrypted with AAD `inf_project_tokens:<projectId>:token`. No read returns it, encrypted or not. */
    tokenEnc: text("token_enc").notNull(),
    status: text("status", { enum: ["ready", "failed"] }).notNull().default("ready"),
    syncedFrom: date("synced_from", { mode: "string" }),
    syncedThrough: date("synced_through", { mode: "string" }),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastErrorCode: text("last_error_code"),
    /** The unknown measurements this token told of; one is told once across all the tokens (INF-D10). */
    reportedMeasurements: text("reported_measurements").array().notNull().default(sql`'{}'::text[]`),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("inf_project_tokens_status_check", sql`${table.status} in ('ready', 'failed')`)],
);

export const infProjects = pgTable("inf_projects", {
  projectId: text("project_id").primaryKey(),
  name: text("name").notNull(),
  services: jsonb("services").$type<ProjectService[]>().notNull().default(sql`'[]'::jsonb`),
  deleted: boolean("deleted").notNull().default(false),
  refreshedAt: timestamp("refreshed_at", { withTimezone: true }).notNull().defaultNow(),
});

// client_id references cli_clients(id): the foreign key is written by hand in the migration, because a core may not
// import another core's schema.
export const infClientSources = pgTable(
  "inf_client_sources",
  {
    clientId: uuid("client_id").primaryKey(),
    kind: text("kind", { enum: ["railway", "manual"] }).notNull(),
    manualAmount: numeric("manual_amount", { precision: 12, scale: 2 }),
    manualCurrency: text("manual_currency", { enum: ["EUR", "USD"] }),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("inf_client_sources_kind_check", sql`${table.kind} in ('railway', 'manual')`),
    check(
      "inf_client_sources_manual_check",
      sql`(${table.kind} = 'manual' and ${table.manualAmount} >= 0 and ${table.manualCurrency} in ('EUR', 'USD'))
        or (${table.kind} = 'railway' and ${table.manualAmount} is null and ${table.manualCurrency} is null)`,
    ),
  ],
);

// service_id is '' for the whole project: two nulls would not collide in the primary key. client_id: foreign key by
// hand in the migration, as in inf_client_sources.
export const infClientLinks = pgTable(
  "inf_client_links",
  {
    clientId: uuid("client_id").notNull(),
    projectId: text("project_id").notNull(),
    serviceId: text("service_id").notNull().default(""),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.serviceId] }), index("inf_client_links_client_idx").on(table.clientId)],
);

export const infUsageDaily = pgTable(
  "inf_usage_daily",
  {
    day: date("day", { mode: "string" }).notNull(),
    projectId: text("project_id").notNull(),
    /** '' when the API brings no service. */
    serviceId: text("service_id").notNull().default(""),
    measurement: text("measurement").notNull(),
    quantity: numeric("quantity", { precision: 20, scale: 8 }).notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.day, table.projectId, table.serviceId, table.measurement] }),
    check("inf_usage_daily_quantity_check", sql`${table.quantity} >= 0`),
  ],
);

export const infPrices = pgTable(
  "inf_prices",
  {
    measurement: text("measurement").notNull(),
    usdPerUnit: numeric("usd_per_unit", { precision: 16, scale: 12 }).notNull(),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.measurement, table.effectiveFrom] }),
    check("inf_prices_usd_check", sql`${table.usdPerUnit} >= 0`),
  ],
);
