import { sql } from "drizzle-orm";
import { bigint, check, index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

import type { IdRecord } from "./codes";

export const pltEvents = pgTable(
  "plt_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    level: text("level", { enum: ["info", "warn", "error"] }).notNull(),
    code: text("code").notNull(),
    clientId: text("client_id"),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    data: jsonb("data").$type<IdRecord>().notNull().default({}),
  },
  // Ascending indexes, read backwards, serve "order by at desc, id desc" exactly.
  (table) => [
    check("plt_events_level_check", sql`${table.level} in ('info', 'warn', 'error')`),
    index("plt_events_at_idx").on(table.at, table.id),
    index("plt_events_client_at_idx").on(table.clientId, table.at, table.id),
  ],
);