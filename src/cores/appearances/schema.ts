import { sql } from "drizzle-orm";
import { boolean, check, customType, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

import type { AppearanceTexts } from "./internal/texts";

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

// bot_id and client_id reference bot_bots(id) and cli_clients(id): the foreign keys are written by
// hand in the migration because a core may not import another core's schema.
export const appAppearances = pgTable(
  "app_appearances",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    botId: uuid("bot_id").notNull(),
    /** Copied from the bot at creation: a bot never changes client. */
    clientId: uuid("client_id").notNull(),
    /** The visible brand name: widget title and `{{brand_name}}` of the prompt. */
    name: text("name").notNull(),
    domains: text("domains").array().notNull(),
    accent: text("accent").notNull(),
    theme: text("theme", { enum: ["light", "dark", "auto"] }).notNull(),
    position: text("position", { enum: ["left", "right"] }).notNull(),
    radius: text("radius", { enum: ["sm", "md", "lg"] }).notNull().default("lg"),
    proactiveEnabled: boolean("proactive_enabled").notNull().default(false),
    proactiveTrigger: text("proactive_trigger", { enum: ["after_delay", "idle"] }).notNull().default("after_delay"),
    proactiveDelaySeconds: integer("proactive_delay_seconds").notNull().default(10),
    /**
     * By language code: always `es` and `en` whole (the previous release reads them without checking), and the other
     * languages once their texts are saved (APP-D1).
     */
    texts: jsonb("texts").$type<AppearanceTexts>().notNull(),
    /** Opt-in conversation persistence across tabs and visits, off by default (APP-D19). */
    conversationPersistence: boolean("conversation_persistence").notNull().default(false),
    poweredByMode: text("powered_by_mode", { enum: ["inherit", "override", "hide"] }).notNull().default("inherit"),
    poweredByName: text("powered_by_name"),
    poweredByUrl: text("powered_by_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("app_appearances_name_check", sql`char_length(${table.name}) between 1 and 80`),
    check("app_appearances_domains_check", sql`cardinality(${table.domains}) >= 1`),
    check("app_appearances_accent_check", sql`${table.accent} ~ '^#[0-9a-f]{6}$'`),
    check("app_appearances_theme_check", sql`${table.theme} in ('light', 'dark', 'auto')`),
    check("app_appearances_position_check", sql`${table.position} in ('left', 'right')`),
    check("app_appearances_radius_check", sql`${table.radius} in ('sm', 'md', 'lg')`),
    check("app_appearances_proactive_trigger_check", sql`${table.proactiveTrigger} in ('after_delay', 'idle')`),
    check("app_appearances_proactive_delay_seconds_check", sql`${table.proactiveDelaySeconds} between 0 and 300`),
    check("app_appearances_powered_by_mode_check", sql`${table.poweredByMode} in ('inherit', 'override', 'hide')`),
    check(
      "app_appearances_powered_by_check",
      sql`(${table.poweredByMode} = 'override') = (${table.poweredByName} is not null and ${table.poweredByUrl} is not null)`,
    ),
    index("app_appearances_bot_created_idx").on(table.botId, table.createdAt, table.id),
  ],
);

/**
 * One row per appearance and kind once an image has been set. Removing an image keeps the row
 * (bytes null) so `version` only ever grows: a URL with an old version never names new bytes.
 */
export const appImages = pgTable(
  "app_images",
  {
    appearanceId: uuid("appearance_id")
      .notNull()
      .references(() => appAppearances.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["logo", "avatar"] }).notNull(),
    bytes: bytea("bytes"),
    type: text("type"),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.appearanceId, table.kind] }),
    check("app_images_kind_check", sql`${table.kind} in ('logo', 'avatar')`),
    check("app_images_type_check", sql`${table.type} in ('image/png', 'image/jpeg', 'image/webp')`),
    check("app_images_bytes_check", sql`(${table.bytes} is null) = (${table.type} is null)`),
  ],
);

/** The instance's default Powered by: one row (id 1), absent until the admin first changes it. */
export const appDefaults = pgTable(
  "app_defaults",
  {
    id: smallint("id").primaryKey().default(1),
    poweredByName: text("powered_by_name"),
    poweredByUrl: text("powered_by_url"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("app_defaults_single_row", sql`${table.id} = 1`)],
);
