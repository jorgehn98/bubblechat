import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// client_id references cli_clients(id) and bot_id bot_bots(id): the foreign keys are written by hand in the
// migration, because a core may not import another core's schema. Both cascade (ALR-D6).

// The alerts key of each client (ALR-D2): one row per client, revoked or not. Only the hash of the key is stored.
export const alrEndpoints = pgTable("alr_endpoints", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  clientId: uuid("client_id").notNull().unique("alr_endpoints_client_key"),
  // Hex SHA-256 of the key.
  keyHash: text("key_hash").notNull().unique("alr_endpoints_key_hash_key"),
  // The first characters of the key, to recognise it in the panel.
  prefix: text("prefix").notNull(),
  // When the current key was made: regenerating resets it.
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastReceivedAt: timestamp("last_received_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

// What the operator's automations reported (ALR-D3). Free text that may hold personal data: it lives only here,
// 90 days from its reception (ALR-D7).
export const alrAlerts = pgTable(
  "alr_alerts",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    clientId: uuid("client_id").notNull(),
    botId: uuid("bot_id"),
    level: text("level", { enum: ["info", "warn", "error"] }).notNull(),
    source: text("source").notNull(),
    title: text("title").notNull(),
    detail: text("detail"),
    url: text("url"),
    // The `at` the sender declared, for information only: the bucket and the purge use the reception.
    declaredAt: timestamp("declared_at", { withTimezone: true }),
    // SHA-256 of client, bot, level, source and title: the alerts of one group (ALR-D4).
    fingerprint: text("fingerprint").notNull(),
    // The UTC hour of the first reception, on the database's clock.
    hour: timestamp("hour", { withTimezone: true }).notNull().default(sql`date_trunc('hour', now(), 'UTC')`),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    lastReceivedAt: timestamp("last_received_at", { withTimezone: true }).notNull().defaultNow(),
    occurrences: integer("occurrences").notNull().default(1),
  },
  (table) => [
    check("alr_alerts_level_check", sql`${table.level} in ('info', 'warn', 'error')`),
    check("alr_alerts_occurrences_check", sql`${table.occurrences} >= 1`),
    check(
      "alr_alerts_length_check",
      sql`char_length(${table.source}) between 1 and 100 and char_length(${table.title}) between 1 and 200
        and coalesce(char_length(${table.detail}), 0) <= 4000 and coalesce(char_length(${table.url}), 0) <= 2000`,
    ),
    uniqueIndex("alr_alerts_group_key").on(table.fingerprint, table.hour),
    index("alr_alerts_received_idx").on(table.receivedAt),
  ],
);