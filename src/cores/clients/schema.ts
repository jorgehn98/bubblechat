import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const cliClients = pgTable(
  "cli_clients",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    name: text("name").notNull(),
    status: text("status", { enum: ["active", "archived"] }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    check("cli_clients_status_check", sql`${table.status} in ('active', 'archived')`),
    check("cli_clients_archived_at_check", sql`(${table.status} = 'archived') = (${table.archivedAt} is not null)`),
    uniqueIndex("cli_clients_name_key").on(sql`lower(${table.name})`),
    index("cli_clients_created_idx").on(table.createdAt, table.id),
  ],
);