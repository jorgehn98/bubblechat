import { sql } from "drizzle-orm";
import { check, date, index, integer, numeric, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const PURPOSES = ["chat", "analytics", "embedding"] as const;
export const KEY_MODES = ["instance", "client"] as const;
/** `started` until the stream settles; it stays so if settlement was lost and only the resolve job wrote the row. */
export const OUTCOMES = ["started", "completed", "aborted", "failed"] as const;
export const COST_STATES = ["known", "pending", "unavailable"] as const;

const inList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

/**
 * One row per billable model request, that is, one per step of a turn. Client,
 * bot and conversation ids are plain text without foreign keys (MDL-D1).
 */
export const mdlCalls = pgTable(
  "mdl_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    turnId: uuid("turn_id").notNull(),
    step: integer("step").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    clientId: text("client_id").notNull(),
    botId: text("bot_id").notNull(),
    // Privacy erasure nulls it and keeps the cost.
    conversationId: text("conversation_id"),
    purpose: text("purpose", { enum: PURPOSES }).notNull(),
    // `instance`: the cost is our own estimate and is never reconciled (decision 0013).
    keyMode: text("key_mode", { enum: KEY_MODES }).notNull(),
    modelRequested: text("model_requested").notNull(),
    modelUsed: text("model_used"),
    providerName: text("provider_name"),
    generationId: text("generation_id"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    // USD credits as OpenRouter reports them, read and written as strings, never as floats.
    costUsd: numeric("cost_usd", { precision: 18, scale: 12 }),
    outcome: text("outcome", { enum: OUTCOMES }).notNull(),
    costState: text("cost_state", { enum: COST_STATES }).notNull(),
    // An HTTP status or a code, never a provider message.
    errorCode: text("error_code"),
    settledAt: timestamp("settled_at", { withTimezone: true }),
  },
  (table) => [
    unique("mdl_calls_turn_step_key").on(table.turnId, table.step),
    unique("mdl_calls_generation_id_key").on(table.generationId),
    check("mdl_calls_step_check", sql`${table.step} >= 0`),
    check("mdl_calls_purpose_check", sql`${table.purpose} in (${inList(PURPOSES)})`),
    check("mdl_calls_key_mode_check", sql`${table.keyMode} in (${inList(KEY_MODES)})`),
    check("mdl_calls_outcome_check", sql`${table.outcome} in (${inList(OUTCOMES)})`),
    check("mdl_calls_cost_state_check", sql`${table.costState} in (${inList(COST_STATES)})`),
    check(
      "mdl_calls_cost_check",
      sql`(${table.costUsd} is null or ${table.costUsd} >= 0) and (${table.costState} <> 'known' or ${table.costUsd} is not null)`,
    ),
    index("mdl_calls_client_at_idx").on(table.clientId, table.at),
    index("mdl_calls_bot_at_idx").on(table.botId, table.at),
    index("mdl_calls_conversation_idx").on(table.conversationId),
  ],
);

/** The levels of a monthly cap that notify once: 80 % (near) and 100 % (reached). */
export const CAP_LEVELS = [0, 80, 100] as const;

/**
 * A bot's optional monthly spend cap in USD credits (MDL-D12). No row, no cap. Ids are plain text without
 * foreign keys (MDL-D1): the panel passes the client of the bot, because models cannot import bots.
 */
export const mdlBotCaps = pgTable(
  "mdl_bot_caps",
  {
    botId: text("bot_id").primaryKey(),
    clientId: text("client_id").notNull(),
    monthlyUsd: numeric("monthly_usd", { precision: 12, scale: 4 }).notNull(),
    // The highest level already notified in `notifiedMonth` (UTC); any change of the cap resets both.
    notifiedLevel: smallint("notified_level").notNull().default(0),
    notifiedMonth: date("notified_month", { mode: "string" }),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("mdl_bot_caps_monthly_check", sql`${table.monthlyUsd} > 0`),
    check("mdl_bot_caps_level_check", sql`${table.notifiedLevel} in (${inList(CAP_LEVELS.map(String))})`),
    index("mdl_bot_caps_client_idx").on(table.clientId),
  ],
);

export const ACCOUNT_SOURCES = ["managed", "manual"] as const;
export const ACCOUNT_STATUSES = ["pending", "ready", "failed", "disabled"] as const;

/**
 * The OpenRouter account of a client (MDL-D13): a workspace and key the app created with the management key
 * (`managed`), or a key the admin pasted (`manual`). No row means the client uses the instance key.
 * `key_enc` is the key encrypted with AAD `mdl_client_accounts:<clientId>:key`; no read returns it.
 */
export const mdlClientAccounts = pgTable(
  "mdl_client_accounts",
  {
    clientId: text("client_id").primaryKey(),
    source: text("source", { enum: ACCOUNT_SOURCES }).notNull(),
    workspaceId: text("workspace_id"),
    workspaceSlug: text("workspace_slug"),
    // OpenRouter's hash of the key, to disable or delete it; a manual key has none.
    keyHash: text("key_hash"),
    // The obfuscated label OpenRouter returns for the key (`sk-or-v1-abc...xyz`), bounded.
    keyLabel: text("key_label"),
    keyEnc: text("key_enc"),
    status: text("status", { enum: ACCOUNT_STATUSES }).notNull(),
    lastErrorCode: text("last_error_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("mdl_client_accounts_source_check", sql`${table.source} in (${inList(ACCOUNT_SOURCES)})`),
    check("mdl_client_accounts_status_check", sql`${table.status} in (${inList(ACCOUNT_STATUSES)})`),
    check("mdl_client_accounts_ready_check", sql`${table.status} <> 'ready' or ${table.keyEnc} is not null`),
    check("mdl_client_accounts_error_code_check", sql`${table.lastErrorCode} is null or ${table.lastErrorCode} ~ '^[a-z][a-z0-9_.]{0,63}$'`),
    uniqueIndex("mdl_client_accounts_workspace_slug_key").on(table.workspaceSlug),
  ],
);
