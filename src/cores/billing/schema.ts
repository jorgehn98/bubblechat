import { sql } from "drizzle-orm";
import { check, date, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, timestamp } from "drizzle-orm/pg-core";

import type { Breakdown } from "./internal/breakdown";

const CURRENCIES = ["EUR", "USD"] as const;
const TAXES = ["excluded", "included"] as const;
const CLOSED_BY = ["job", "admin"] as const;

const inList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

/**
 * The instance's billing settings: one row (id 1), absent until the admin first changes something;
 * reads then return these same defaults. Amounts are `numeric` and travel as decimal text (BIL-D1).
 */
export const bilSettings = pgTable(
  "bil_settings",
  {
    id: smallint("id").primaryKey().default(1),
    currency: text("currency", { enum: CURRENCIES }).notNull().default("EUR"),
    openrouterFeePct: numeric("openrouter_fee_pct", { precision: 5, scale: 2 }).notNull().default("5.50"),
    defaultMonthlyFee: numeric("default_monthly_fee", { precision: 12, scale: 2 }).notNull().default("0"),
    defaultMarginPct: numeric("default_margin_pct", { precision: 6, scale: 2 }).notNull().default("0"),
    taxes: text("taxes", { enum: TAXES }).notNull().default("excluded"),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("bil_settings_single_row", sql`${table.id} = 1`),
    check("bil_settings_currency_check", sql`${table.currency} in (${inList(CURRENCIES)})`),
    check("bil_settings_taxes_check", sql`${table.taxes} in (${inList(TAXES)})`),
    check("bil_settings_fee_pct_check", sql`${table.openrouterFeePct} between 0 and 100`),
    check("bil_settings_monthly_fee_check", sql`${table.defaultMonthlyFee} between 0 and 1000000`),
    check("bil_settings_margin_pct_check", sql`${table.defaultMarginPct} between -100 and 1000`),
  ],
);

/**
 * What one client pays on top of its costs. A null column means "the instance default"; a client with
 * both null has no row. The id is plain text without a foreign key (MDL-D1, BIL-D2): clients is another owner.
 */
export const bilClientPricing = pgTable(
  "bil_client_pricing",
  {
    clientId: text("client_id").primaryKey(),
    monthlyFee: numeric("monthly_fee", { precision: 12, scale: 2 }),
    marginPct: numeric("margin_pct", { precision: 6, scale: 2 }),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("bil_client_pricing_monthly_fee_check", sql`${table.monthlyFee} between 0 and 1000000`),
    check("bil_client_pricing_margin_pct_check", sql`${table.marginPct} between -100 and 1000`),
    check("bil_client_pricing_not_empty_check", sql`${table.monthlyFee} is not null or ${table.marginPct} is not null`),
  ],
);

/** ECB reference rates, USD per 1 EUR, only for the days the ECB publishes. A stored rate never changes (BIL-D4). */
export const bilFxRates = pgTable(
  "bil_fx_rates",
  {
    day: date("day", { mode: "string" }).primaryKey(),
    usdPerEur: numeric("usd_per_eur", { precision: 10, scale: 4 }).notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("bil_fx_rates_positive_check", sql`${table.usdPerEur} > 0`)],
);

/**
 * The frozen amounts of a client's month. Append-only: nothing updates or deletes a row, a correction is a
 * new revision (BIL-D8). The client id is plain text without a foreign key, like the rest of the core.
 */
export const bilMonthCloses = pgTable(
  "bil_month_closes",
  {
    clientId: text("client_id").notNull(),
    // First day of the UTC month.
    month: date("month", { mode: "string" }).notNull(),
    revision: integer("revision").notNull(),
    currency: text("currency", { enum: CURRENCIES }).notNull(),
    // The rounded components; total is their sum.
    fee: numeric("fee", { precision: 14, scale: 2 }).notNull(),
    infra: numeric("infra", { precision: 14, scale: 2 }).notNull(),
    ai: numeric("ai", { precision: 14, scale: 2 }).notNull(),
    commission: numeric("commission", { precision: 14, scale: 2 }).notNull(),
    margin: numeric("margin", { precision: 14, scale: 2 }).notNull(),
    total: numeric("total", { precision: 14, scale: 2 }).notNull(),
    feePct: numeric("fee_pct", { precision: 5, scale: 2 }).notNull(),
    marginPct: numeric("margin_pct", { precision: 6, scale: 2 }).notNull(),
    reconciledDays: integer("reconciled_days").notNull(),
    daysInMonth: integer("days_in_month").notNull(),
    // The latest ECB day whose rate went into the amounts; null when no conversion was needed.
    fxLastDay: date("fx_last_day", { mode: "string" }),
    breakdown: jsonb("breakdown").$type<Breakdown>().notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
    closedBy: text("closed_by", { enum: CLOSED_BY }).notNull(),
    closedByUser: text("closed_by_user"),
  },
  (table) => [
    primaryKey({ name: "bil_month_closes_pkey", columns: [table.clientId, table.month, table.revision] }),
    check("bil_month_closes_month_check", sql`extract(day from ${table.month}) = 1`),
    check("bil_month_closes_revision_check", sql`${table.revision} >= 1`),
    check("bil_month_closes_currency_check", sql`${table.currency} in (${inList(CURRENCIES)})`),
    check("bil_month_closes_closed_by_check", sql`${table.closedBy} in (${inList(CLOSED_BY)})`),
    check("bil_month_closes_closed_by_user_check", sql`(${table.closedBy} = 'admin') = (${table.closedByUser} is not null)`),
    check("bil_month_closes_days_check", sql`${table.daysInMonth} between 28 and 31 and ${table.reconciledDays} between 0 and ${table.daysInMonth}`),
    check("bil_month_closes_total_check", sql`${table.total} = ${table.fee} + ${table.infra} + ${table.ai} + ${table.commission} + ${table.margin}`),
  ],
);
