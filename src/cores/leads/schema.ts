import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { StoredHeader } from "@/platform/outbound";

import { WEBHOOK_FORMATS } from "./internal/body";
import type { FormField } from "./internal/fields";

export const DELIVERY_STATES = ["none", "pending", "delivered", "failed"] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

/** Months a bot's leads are kept when its form has none set (the daily purge applies it). */
export const DEFAULT_RETENTION_MONTHS = 24;

// bot_id and client_id reference bot_bots(id) and cli_clients(id): the foreign keys are written by
// hand in the migration because a core may not import another core's schema.
export const ledForms = pgTable(
  "led_forms",
  {
    botId: uuid("bot_id").primaryKey(),
    clientId: uuid("client_id").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    fields: jsonb("fields").$type<FormField[]>().notNull(),
    retentionMonths: integer("retention_months").notNull().default(DEFAULT_RETENTION_MONTHS),
    webhookUrl: text("webhook_url"),
    headers: jsonb("headers").$type<StoredHeader[]>().notNull().default(sql`'[]'::jsonb`),
    webhookEnabled: boolean("webhook_enabled").notNull().default(false),
    webhookFormat: text("webhook_format", { enum: WEBHOOK_FORMATS }).notNull().default("envelope"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("led_forms_retention_check", sql`${table.retentionMonths} between 1 and 120`),
    check("led_forms_webhook_check", sql`not ${table.webhookEnabled} or ${table.webhookUrl} is not null`),
    check("led_forms_webhook_format_check", sql`${table.webhookFormat} in ('envelope', 'flat')`),
  ],
);

// conversation_id and appearance_id are plain uuids on purpose, with no foreign key (LED-D2): leads
// have their own retention and must outlive the conversation they came from.
export const ledLeads = pgTable(
  "led_leads",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    botId: uuid("bot_id").notNull(),
    clientId: uuid("client_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    appearanceId: uuid("appearance_id").notNull(),
    language: text("language").notNull(),
    /** Only the form's fields, by key. */
    data: jsonb("data").$type<Record<string, string>>().notNull(),
    emailNorm: text("email_norm").notNull(),
    phoneNorm: text("phone_norm"),
    revision: integer("revision").notNull().default(1),
    delivery: text("delivery", { enum: DELIVERY_STATES }).notNull().default("none"),
    attempts: integer("attempts").notNull().default(0),
    lastErrorCode: text("last_error_code"),
    deliveredRevision: integer("delivered_revision").notNull().default(0),
    /** When the current `delivered_revision` was accepted; null until something is delivered. */
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    /** When the delivery job last worked this lead, whatever came of it (LED-D10): an attempt, not necessarily a request. */
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    /** What the first accepted delivery that reported minutes said it saved (LED-D23): a contact counts once, whatever its corrections say. */
    timeSavedMinutes: integer("time_saved_minutes"),
    /** Captured in a test conversation of the panel's «Probar» view (LED-D22): saved and delivered, labelled and left out of the counts. */
    test: boolean("test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("led_leads_conversation_key").on(table.conversationId),
    check("led_leads_delivery_check", sql`${table.delivery} in ('none', 'pending', 'delivered', 'failed')`),
    check("led_leads_language_check", sql`char_length(${table.language}) <= 35`),
    check("led_leads_revision_check", sql`${table.revision} >= 1 and ${table.deliveredRevision} between 0 and ${table.revision}`),
    check("led_leads_time_saved_check", sql`${table.timeSavedMinutes} is null or ${table.timeSavedMinutes} between 0 and 480`),
    index("led_leads_client_created_idx").on(table.clientId, table.createdAt, table.id),
    index("led_leads_bot_created_idx").on(table.botId, table.createdAt, table.id),
    index("led_leads_email_norm_idx").on(table.emailNorm),
    // For the person search (findPerson, erasePerson).
    index("led_leads_phone_norm_idx").on(table.phoneNorm),
  ],
);
