import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import type { ReasoningEffort } from "@/cores/models";
import { VISITOR_LANGUAGES, VISITOR_LANGUAGES_SQL, type VisitorLanguage } from "@/platform/i18n/visitor-languages";

import type { AgentSettings } from "./internal/types";
import { BOT_LIMITS, REASONING_EFFORT_SQL } from "./internal/limits";
import type { AgentConfigField } from "./internal/rules";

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
    // Null is "not set": nothing is sent to the model and nothing is applied (BOT-D12).
    reasoningEffort: text("reasoning_effort").$type<ReasoningEffort>(),
    maxOutputTokens: integer("max_output_tokens"),
    turnTimeoutSeconds: integer("turn_timeout_seconds"),
    toolTimeoutSeconds: integer("tool_timeout_seconds"),
    maxSteps: integer("max_steps"),
    maxToolCalls: integer("max_tool_calls"),
    historyMessages: integer("history_messages"),
    mcpConcurrentCalls: integer("mcp_concurrent_calls"),
    // The OpenRouter provider the bot pins for its models (BOT-D13); null lets OpenRouter choose, as before.
    provider: text("provider"),
    // Only that provider (`provider.only`), or that one first and others when it fails (`provider.order`).
    providerOnly: boolean("provider_only").notNull().default(false),
    // The only hosts whose pictures the widget loads in an answer (BOT-D15); none shows no pictures.
    imageHosts: text("image_hosts").array().notNull().default(sql`'{}'::text[]`),
    // Whether the widget shows thumbs up/down under each assistant answer (off by default).
    feedbackEnabled: boolean("feedback_enabled").notNull().default(false),
    // The visitor languages the bot offers, in the catalogue's order, and the one used when none fits (BOT-D14).
    languages: text("languages").array().$type<VisitorLanguage[]>().notNull().default(sql`'{es,en}'::text[]`),
    defaultLanguage: text("default_language").$type<VisitorLanguage>().notNull().default("es"),
    status: text("status", { enum: ["active", "paused"] }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("bot_bots_status_check", sql`${table.status} in ('active', 'paused')`),
    check("bot_bots_provider_check", sql`(${table.provider} is null or char_length(${table.provider}) between 1 and 129) and (${table.provider} is not null or not ${table.providerOnly})`),
    check("bot_bots_image_hosts_check", sql`cardinality(${table.imageHosts}) <= ${sql.raw(String(BOT_LIMITS.imageHosts))}`),
    check("bot_bots_name_check", sql`char_length(${table.name}) between 1 and 120`),
    check("bot_bots_prompt_check", sql`char_length(${table.systemPrompt}) between 1 and ${sql.raw(String(BOT_LIMITS.promptChars))}`),
    check("bot_bots_fallbacks_check", sql`cardinality(${table.fallbackModels}) <= 3 and not (${table.model} = any(${table.fallbackModels}))`),
    check("bot_bots_reasoning_effort_check", sql`${table.reasoningEffort} is null or ${table.reasoningEffort} in (${sql.raw(REASONING_EFFORT_SQL)})`),
    check("bot_bots_output_tokens_check", sql`${table.maxOutputTokens} is null or ${table.maxOutputTokens} between ${sql.raw(String(BOT_LIMITS.maxOutputTokens.min))} and ${sql.raw(String(BOT_LIMITS.maxOutputTokens.max))}`),
    check("bot_bots_turn_timeout_check", sql`${table.turnTimeoutSeconds} is null or ${table.turnTimeoutSeconds} between ${sql.raw(String(BOT_LIMITS.turnTimeoutSeconds.min))} and ${sql.raw(String(BOT_LIMITS.turnTimeoutSeconds.max))}`),
    check("bot_bots_tool_timeout_check", sql`${table.toolTimeoutSeconds} is null or ${table.toolTimeoutSeconds} between ${sql.raw(String(BOT_LIMITS.toolTimeoutSeconds.min))} and ${sql.raw(String(BOT_LIMITS.toolTimeoutSeconds.max))}`),
    check("bot_bots_max_steps_check", sql`${table.maxSteps} is null or ${table.maxSteps} between ${sql.raw(String(BOT_LIMITS.maxSteps.min))} and ${sql.raw(String(BOT_LIMITS.maxSteps.max))}`),
    check("bot_bots_history_messages_check", sql`${table.historyMessages} is null or ${table.historyMessages} between ${sql.raw(String(BOT_LIMITS.historyMessages.min))} and ${sql.raw(String(BOT_LIMITS.historyMessages.max))}`),
    check("bot_bots_mcp_concurrent_calls_check", sql`${table.mcpConcurrentCalls} is null or ${table.mcpConcurrentCalls} between ${sql.raw(String(BOT_LIMITS.mcpConcurrentCalls.min))} and ${sql.raw(String(BOT_LIMITS.mcpConcurrentCalls.max))}`),
    check("bot_bots_max_tool_calls_check", sql`${table.maxToolCalls} is null or ${table.maxToolCalls} between ${sql.raw(String(BOT_LIMITS.maxToolCalls.min))} and ${sql.raw(String(BOT_LIMITS.maxToolCalls.max))}`),
    // At least one, all from the catalogue, none twice (a CHECK cannot hold a subquery, so each code is counted
    // with array_positions), and the default among them.
    check(
      "bot_bots_languages_check",
      sql`cardinality(${table.languages}) >= 1 and ${table.languages} <@ ${sql.raw(VISITOR_LANGUAGES_SQL)} and ${table.defaultLanguage} = any(${table.languages}) and ${sql.raw(
        VISITOR_LANGUAGES.map((language) => `cardinality(array_positions("languages", '${language}')) <= 1`).join(" and "),
      )}`,
    ),
    index("bot_bots_client_created_idx").on(table.clientId, table.createdAt, table.id),
    index("bot_bots_created_idx").on(table.createdAt, table.id),
  ],
);

// Immutable snapshots of the agent configuration (BOT-D16). The bot_id foreign key (bot_bots) is written by hand in
// the migration because a core may not import another core's schema; restored_from is declared there too with SET NULL.
export const botAgentVersions = pgTable(
  "bot_agent_versions",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    botId: uuid("bot_id").notNull(),
    // clock_timestamp() is the insertion instant, not the transaction start, so concurrent saves stay ordered.
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    actorType: text("actor_type", { enum: ["admin", "system"] }).notNull(),
    actorId: text("actor_id").notNull(),
    origin: text("origin", { enum: ["initial", "created", "updated", "restored"] }).notNull(),
    restoredFrom: bigint("restored_from", { mode: "number" }),
    changedFields: text("changed_fields").array().$type<AgentConfigField[]>().notNull().default(sql`'{}'::text[]`),
    schemaVersion: integer("schema_version").notNull().default(1),
    settings: jsonb("settings").$type<AgentSettings>().notNull(),
  },
  (table) => [
    check(
      "bot_agent_versions_actor_check",
      sql`${table.actorType} in ('admin', 'system') and char_length(${table.actorId}) between 1 and 128`,
    ),
    check("bot_agent_versions_origin_check", sql`${table.origin} in ('initial', 'created', 'updated', 'restored')`),
    check("bot_agent_versions_schema_version_check", sql`${table.schemaVersion} >= 1`),
    check("bot_agent_versions_settings_check", sql`jsonb_typeof(${table.settings}) = 'object'`),
    index("bot_agent_versions_bot_created_idx").on(table.botId, table.createdAt, table.id),
  ],
);
