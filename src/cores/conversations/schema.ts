import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

import { MAX_STORED_TEXT_LENGTH, MAX_VISITOR_TEXT_LENGTH } from "./internal/rules";

export const ROLES = ["user", "assistant"] as const;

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
  },
  (table) => [
    check("cnv_messages_role_check", sql`${table.role} in ('user', 'assistant')`),
    check("cnv_messages_text_check", sql`char_length(${table.text}) <= ${sql.raw(String(MAX_STORED_TEXT_LENGTH))}`),
    check("cnv_messages_text_not_empty_check", sql`char_length(${table.text}) >= 1`),
    // char_length counts code points and the app counts UTF-16 units, which are
    // never fewer: a text within the app's limit always passes this check.
    check(
      "cnv_messages_user_text_check",
      sql`${table.role} <> 'user' or char_length(${table.text}) <= ${sql.raw(String(MAX_VISITOR_TEXT_LENGTH))}`,
    ),
    index("cnv_messages_conversation_idx").on(table.conversationId, table.id),
  ],
);

/** Per-bot settings of this core. Written by setRetention, which arrives in stage 3 with the purge. */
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