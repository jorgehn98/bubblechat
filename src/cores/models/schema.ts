import { sql } from "drizzle-orm";
import { check, index, integer, numeric, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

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