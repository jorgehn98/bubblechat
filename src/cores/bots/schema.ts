import { sql } from "drizzle-orm";
import { boolean, check, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// client_id references cli_clients(id): the foreign key is written by hand in the migration
// because a core may not import another core's schema.
export const botBots = pgTable(
  "bot_bots",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    clientId: uuid("client_id").notNull(),
    name: text("name").notNull(),
    systemPrompt: text("system_prompt").notNull(),
    model: text("model").notNull(),
    fallbackModels: text("fallback_models").array().notNull().default(sql`'{}'::text[]`),
    zdr: boolean("zdr").notNull().default(false),
    status: text("status", { enum: ["active", "paused"] }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("bot_bots_status_check", sql`${table.status} in ('active', 'paused')`),
    check("bot_bots_name_check", sql`char_length(${table.name}) between 1 and 120`),
    check("bot_bots_prompt_check", sql`char_length(${table.systemPrompt}) between 1 and 20000`),
    check("bot_bots_fallbacks_check", sql`cardinality(${table.fallbackModels}) <= 3 and not (${table.model} = any(${table.fallbackModels}))`),
    index("bot_bots_client_created_idx").on(table.clientId, table.createdAt, table.id),
    index("bot_bots_created_idx").on(table.createdAt, table.id),
  ],
);
