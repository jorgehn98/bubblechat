import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { FEEDBACK_VALUES, MAX_TOOL_INPUT_BYTES, MAX_VISITOR_TEXT_LENGTH } from "./internal/rules";

export const ROLES = ["user", "assistant"] as const;
export const TOOL_STATUSES = ["ok", "error"] as const;

/** Retention of a bot's conversations when it has no cnv_bot_settings row (CNV-D7). */
export const DEFAULT_RETENTION_MONTHS = 12;

/**
 * One widget session and its conversation. Only the sha256 of the session
 * token is stored (CNV-D2). The client id references cli_clients(id) with a key
 * declared in the migration (CNV-D1); bot and appearance ids are plain text.
 */
export const cnvConversations = pgTable(
  "cnv_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // References cli_clients(id) ON DELETE RESTRICT: the foreign key is declared in
    // the migration, because this core may not import the clients schema.
    clientId: uuid("client_id").notNull(),
    botId: text("bot_id").notNull(),
    appearanceId: text("appearance_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    language: text("language").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    /** When the contact notice was first shown to the visitor; null until then (CNV-D12). */
    contactNoticeAt: timestamp("contact_notice_at", { withTimezone: true }),
    /** Opened from the panel's «Probar» view by a signed-in user (CNV-D18): listed with a label, left out of counts and analysis. */
    test: boolean("test").notNull().default(false),
  },
  (table) => [
    unique("cnv_conversations_token_hash_key").on(table.tokenHash),
    check("cnv_conversations_expiry_check", sql`${table.expiresAt} > ${table.createdAt}`),
    check("cnv_conversations_token_hash_check", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "cnv_conversations_language_check",
      sql`char_length(${table.language}) <= 35 and ${table.language} ~ '^[a-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$'`,
    ),
    index("cnv_conversations_client_last_message_idx").on(table.clientId, table.lastMessageAt, table.id),
    index("cnv_conversations_bot_created_idx").on(table.botId, table.createdAt),
    // The admin lists every client's conversations by last message.
    index("cnv_conversations_last_message_idx").on(table.lastMessageAt, table.id),
  ],
);

export const cnvMessages = pgTable(
  "cnv_messages",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => cnvConversations.id, { onDelete: "cascade" }),
    role: text("role", { enum: ROLES }).notNull(),
    text: text("text").notNull(),
    // False when the answer was cut short: the stream failed or it was truncated.
    complete: boolean("complete").notNull().default(true),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    // Opaque reference an assistant message is rated by; null for visitor messages and older rows.
    ref: text("ref"),
    // The visitor's current rating of an assistant message, and when they gave it.
    feedback: text("feedback", { enum: FEEDBACK_VALUES }),
    feedbackAt: timestamp("feedback_at", { withTimezone: true }),
    // The send of the widget a question and its answer belong to (CNV-D21); null for older rows and widgets.
    sendId: text("send_id"),
    // The last attempt accepted for that send, only on the question.
    sendAttempt: integer("send_attempt"),
  },
  (table) => [
    check("cnv_messages_role_check", sql`${table.role} in ('user', 'assistant')`),
    check("cnv_messages_text_not_empty_check", sql`char_length(${table.text}) >= 1`),
    // char_length counts code points and the app counts UTF-16 units, which are
    // never fewer: a text within the app's limit always passes this check.
    check(
      "cnv_messages_user_text_check",
      sql`${table.role} <> 'user' or char_length(${table.text}) <= ${sql.raw(String(MAX_VISITOR_TEXT_LENGTH))}`,
    ),
    check(
      "cnv_messages_ref_check",
      sql`${table.ref} is null or (${table.role} = 'assistant' and ${table.ref} ~ '^[A-Za-z0-9_-]{32}$')`,
    ),
    check(
      "cnv_messages_feedback_check",
      sql`(${table.feedback} is null) = (${table.feedbackAt} is null) and (${table.feedback} is null or (${table.role} = 'assistant' and ${table.feedback} in ('positive', 'negative')))`,
    ),
    check("cnv_messages_send_id_check", sql`${table.sendId} is null or ${table.sendId} ~ '^[0-9a-f]{32}$'`),
    check(
      "cnv_messages_send_attempt_check",
      sql`(${table.sendAttempt} is not null) = (${table.role} = 'user' and ${table.sendId} is not null) and (${table.sendAttempt} is null or ${table.sendAttempt} >= 1)`,
    ),
    index("cnv_messages_conversation_idx").on(table.conversationId, table.id),
    uniqueIndex("cnv_messages_conversation_ref_key").on(table.conversationId, table.ref).where(sql`${table.ref} is not null`),
    uniqueIndex("cnv_messages_conversation_send_key").on(table.conversationId, table.sendId, table.role).where(sql`${table.sendId} is not null`),
  ],
);

/**
 * One call the model made to a tool during a turn (CNV-D10). The caller redacts
 * `input` before it reaches this core; the output of the tool is never stored,
 * only how many results it had. Deleting a conversation deletes its calls.
 */
export const cnvToolCalls = pgTable(
  "cnv_tool_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => cnvConversations.id, { onDelete: "cascade" }),
    // The turn_id of the mdl_calls rows of the same turn; models owns that table, so no FK.
    turnId: uuid("turn_id").notNull(),
    name: text("name").notNull(),
    status: text("status", { enum: TOOL_STATUSES }).notNull(),
    code: text("code"),
    durationMs: integer("duration_ms").notNull(),
    input: jsonb("input"),
    resultCount: integer("result_count"),
    /** What the webhook's response said it saved (CNV-D19); null when it did not say, or said something else. */
    timeSavedMinutes: integer("time_saved_minutes"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("cnv_tool_calls_name_check", sql`${table.name} ~ '^[a-z][a-z0-9_]{0,63}$'`),
    check("cnv_tool_calls_status_check", sql`${table.status} in ('ok', 'error')`),
    check("cnv_tool_calls_code_check", sql`${table.code} is null or ${table.code} ~ '^[a-z0-9_.-]{1,64}$'`),
    // An error always says why; a call that worked has no code.
    check("cnv_tool_calls_error_code_check", sql`(${table.status} = 'error') = (${table.code} is not null)`),
    check("cnv_tool_calls_duration_check", sql`${table.durationMs} >= 0`),
    // The app caps the JSON at 4000 UTF-16 units; UTF-8 takes at most 3 bytes per unit (a surrogate pair is 4 bytes for 2 units).
    check("cnv_tool_calls_input_check", sql`${table.input} is null or octet_length(${table.input}::text) <= ${sql.raw(String(MAX_TOOL_INPUT_BYTES))}`),
    check("cnv_tool_calls_result_count_check", sql`${table.resultCount} is null or ${table.resultCount} >= 0`),
    // Only a call that worked can have saved time.
    check("cnv_tool_calls_time_saved_check", sql`${table.timeSavedMinutes} is null or (${table.status} = 'ok' and ${table.timeSavedMinutes} between 0 and 480)`),
    index("cnv_tool_calls_conversation_idx").on(table.conversationId, table.at, table.id),
  ],
);

/** Per-bot settings of this core: the retention months, written by setRetention and read by the daily purge (CNV-D13). */
export const cnvBotSettings = pgTable(
  "cnv_bot_settings",
  {
    botId: text("bot_id").primaryKey(),
    // References cli_clients(id) ON DELETE RESTRICT, declared in the migration like the one above.
    clientId: uuid("client_id").notNull(),
    retentionMonths: smallint("retention_months").notNull().default(DEFAULT_RETENTION_MONTHS),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("cnv_bot_settings_retention_check", sql`${table.retentionMonths} between 1 and 120`)],
);