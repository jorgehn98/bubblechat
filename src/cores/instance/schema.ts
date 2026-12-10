import { sql } from "drizzle-orm";
import { check, customType, pgTable, smallint, text, timestamp } from "drizzle-orm/pg-core";

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

/** The instance's own settings: one row (id 1), absent until the admin first changes something. */
export const insSettings = pgTable(
  "ins_settings",
  {
    id: smallint("id").primaryKey().default(1),
    panelName: text("panel_name"),
    accent: text("accent"),
    logo: bytea("logo"),
    logoType: text("logo_type"),
    logoUpdatedAt: timestamp("logo_updated_at", { withTimezone: true }),
    sourceUrl: text("source_url"),
    internalHosts: text("internal_hosts").array().notNull().default(sql`'{}'::text[]`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("ins_settings_single_row", sql`${table.id} = 1`),
    check(
      "ins_settings_logo_check",
      sql`(${table.logo} is null) = (${table.logoType} is null) and (${table.logo} is null) = (${table.logoUpdatedAt} is null)`,
    ),
    check("ins_settings_logo_type_check", sql`${table.logoType} in ('image/png', 'image/jpeg', 'image/webp')`),
  ],
);
