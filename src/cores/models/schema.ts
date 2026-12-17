import { sql } from "drizzle-orm";
import { bigint, check, date, index, integer, numeric, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const PURPOSES = ["chat", "analytics", "embedding", "rerank"] as const;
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
    // The appearance the turn came through; null for calls outside one (embeddings).
    appearanceId: text("appearance_id"),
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
    // Milliseconds of the model request (one step of chat, or one embed/object/rerank call).
    durationMs: integer("duration_ms"),
    // Time to the first non-empty text delta of a streaming chat step; null when there is none.
    firstTokenMs: integer("first_token_ms"),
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
    check("mdl_calls_duration_check", sql`${table.durationMs} is null or ${table.durationMs} >= 0`),
    check(
      "mdl_calls_first_token_check",
      sql`${table.firstTokenMs} is null or (${table.durationMs} is not null and ${table.firstTokenMs} >= 0 and ${table.firstTokenMs} <= ${table.durationMs})`,
    ),
    index("mdl_calls_client_at_idx").on(table.clientId, table.at),
    index("mdl_calls_bot_at_idx").on(table.botId, table.at),
    index("mdl_calls_conversation_idx").on(table.conversationId),
    // The daily sweeps (MDL-D20) look for the few rows still open among all of them.
    index("mdl_calls_started_idx").on(table.at).where(sql`${table.outcome} = 'started'`),
    index("mdl_calls_pending_idx").on(table.at).where(sql`${table.costState} = 'pending'`),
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
    // When the current key was stored: a day is only reconciled with the key that existed then.
    keySetAt: timestamp("key_set_at", { withTimezone: true }),
    // Since when a `disabled` account has been off; null while it is not.
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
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

const usd = (name: string) => numeric(name, { precision: 18, scale: 12 });

/**
 * What OpenRouter says a client's key spent on a UTC day, per model. A pasted key only knows its total, so it
 * has one row with model `*` and no counts.
 */
export const mdlDailyActuals = pgTable(
  "mdl_daily_actuals",
  {
    clientId: text("client_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    model: text("model").notNull(),
    usageUsd: usd("usage_usd").notNull(),
    requests: integer("requests"),
    promptTokens: bigint("prompt_tokens", { mode: "number" }),
    completionTokens: bigint("completion_tokens", { mode: "number" }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "mdl_daily_actuals_pkey", columns: [table.clientId, table.day, table.model] }),
    check("mdl_daily_actuals_usage_check", sql`${table.usageUsd} >= 0`),
  ],
);

export const RECONCILE_SOURCES = ["activity", "key_usage"] as const;
/** `open`: the row only exists to be locked or to keep a marker; it counts as not reconciled. */
export const RECONCILE_STATUSES = ["open", "ok", "failed"] as const;

/**
 * The state of the reconciliation of a client's UTC day. `cumulative_start_usd` is the marker of a pasted key:
 * its total spend at 00:00 UTC of this day, read at `cumulative_at`.
 */
export const mdlReconciledDays = pgTable(
  "mdl_reconciled_days",
  {
    clientId: text("client_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    source: text("source", { enum: RECONCILE_SOURCES }).notNull(),
    status: text("status", { enum: RECONCILE_STATUSES }).notNull(),
    estimateUsd: usd("estimate_usd"),
    actualUsd: usd("actual_usd"),
    errorCode: text("error_code"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }),
    cumulativeStartUsd: usd("cumulative_start_usd"),
    cumulativeAt: timestamp("cumulative_at", { withTimezone: true }),
    alertedAt: timestamp("alerted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ name: "mdl_reconciled_days_pkey", columns: [table.clientId, table.day] }),
    check("mdl_reconciled_days_source_check", sql`${table.source} in (${inList(RECONCILE_SOURCES)})`),
    check("mdl_reconciled_days_status_check", sql`${table.status} in (${inList(RECONCILE_STATUSES)})`),
    check("mdl_reconciled_days_ok_check", sql`${table.status} <> 'ok' or ${table.actualUsd} is not null`),
    check("mdl_reconciled_days_error_code_check", sql`${table.errorCode} is null or ${table.errorCode} ~ '^[a-z][a-z0-9_.]{0,63}$'`),
  ],
);

/** A bot's day of unusual spend, one row per bot and UTC day. */
export const mdlSpendAnomalies = pgTable(
  "mdl_spend_anomalies",
  {
    botId: text("bot_id").notNull(),
    clientId: text("client_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    spentUsd: usd("spent_usd").notNull(),
    baselineUsd: usd("baseline_usd").notNull(),
    detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "mdl_spend_anomalies_pkey", columns: [table.botId, table.day] }),
    index("mdl_spend_anomalies_updated_idx").on(table.updatedAt),
  ],
);
