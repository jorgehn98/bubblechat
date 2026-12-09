import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { StoredHeader } from "@/platform/outbound";

import type { ContextFields, NormalizedSchema } from "./internal/contract";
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
