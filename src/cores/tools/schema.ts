import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { StoredHeader } from "@/platform/outbound";

import type { ContextFields, McpToolEntry, NormalizedSchema } from "./internal/contract";
import { TOOL_LIMITS } from "./internal/limits";

// bot_id references bot_bots(id) and client_id references cli_clients(id): the foreign keys are written
// by hand in the migration, because a core may not import another core's schema.
export const tolHttpTools = pgTable(
  "tol_http_tools",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    botId: uuid("bot_id").notNull(),
    clientId: uuid("client_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull(),
    url: text("url").notNull(),
    method: text("method", { enum: ["POST", "GET"] }).notNull(),
    headers: jsonb("headers").$type<StoredHeader[]>().notNull().default(sql`'[]'::jsonb`),
    /** Already normalized (TOL-D3): the Zod that validates a call and the JSON the model reads come from it. */
    inputSchema: jsonb("input_schema").$type<NormalizedSchema>().notNull(),
    contextFields: jsonb("context_fields").$type<ContextFields>().notNull().default(sql`'{}'::jsonb`),
    timeoutMs: integer("timeout_ms").notNull().default(TOOL_LIMITS.timeoutMs.default),
    personalData: boolean("personal_data").notNull().default(false),
    /** Names of the input properties whose value the call log keeps. */
    recordFields: text("record_fields").array().notNull().default(sql`'{}'::text[]`),
    enabled: boolean("enabled").notNull().default(false),
    /** The code of the last real call that failed, until one works (TOL-D10). */
    lastErrorCode: text("last_error_code"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    // The admin's user id, with no foreign key and no name copied (as kno_documents.created_by).
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("tol_http_tools_bot_idx").on(table.botId),
    // Defense in depth: the name is checked in the application under the bot's lock (TOL-D2).
    uniqueIndex("tol_http_tools_bot_name_key").on(table.botId, table.name),
    check("tol_http_tools_name_check", sql`${table.name} ~ '^[a-z][a-z0-9_]{0,47}$'`),
    check("tol_http_tools_description_check", sql`char_length(${table.description}) between 1 and ${sql.raw(String(TOOL_LIMITS.descriptionMax))}`),
    check("tol_http_tools_method_check", sql`${table.method} in ('POST', 'GET')`),
    check(
      "tol_http_tools_timeout_check",
      sql`${table.timeoutMs} between ${sql.raw(String(TOOL_LIMITS.timeoutMs.min))} and ${sql.raw(String(TOOL_LIMITS.timeoutMs.max))}`,
    ),
  ],
);

// bot_id and client_id: foreign keys by hand in the migration, as in tol_http_tools.
export const tolMcpServers = pgTable(
  "tol_mcp_servers",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    botId: uuid("bot_id").notNull(),
    clientId: uuid("client_id").notNull(),
    /** What the model's tool names start with: `<prefix>_<remote name>` (TOL-D14). */
    prefix: text("prefix").notNull(),
    url: text("url").notNull(),
    headers: jsonb("headers").$type<StoredHeader[]>().notNull().default(sql`'[]'::jsonb`),
    timeoutMs: integer("timeout_ms").notNull().default(TOOL_LIMITS.timeoutMs.default),
    enabled: boolean("enabled").notNull().default(false),
    /** What the last refresh negotiated and found. */
    protocolVersion: text("protocol_version"),
    serverName: text("server_name"),
    serverVersion: text("server_version"),
    /** The cache of the server's tools and the admin's permissions on them, together, in remoteName order (TOL-D13). */
    tools: jsonb("tools").$type<McpToolEntry[]>().notNull().default(sql`'[]'::jsonb`),
    refreshedAt: timestamp("refreshed_at", { withTimezone: true }),
    /** The code of the last refresh or real call that failed, until one works. */
    lastErrorCode: text("last_error_code"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("tol_mcp_servers_bot_idx").on(table.botId),
    uniqueIndex("tol_mcp_servers_bot_prefix_key").on(table.botId, table.prefix),
    check("tol_mcp_servers_prefix_check", sql`${table.prefix} ~ '^[a-z][a-z0-9]{0,11}$'`),
    check(
      "tol_mcp_servers_timeout_check",
      sql`${table.timeoutMs} between ${sql.raw(String(TOOL_LIMITS.timeoutMs.min))} and ${sql.raw(String(TOOL_LIMITS.timeoutMs.max))}`,
    ),
  ],
);
