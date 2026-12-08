import { sql } from "drizzle-orm";
import { check, pgTable, smallint, timestamp } from "drizzle-orm/pg-core";

/** A single row: when the worker last ran its heartbeat job. */
export const pltWorkerHeartbeat = pgTable(
  "plt_worker_heartbeat",
  {
    id: smallint("id").primaryKey().default(1),
    beatAt: timestamp("beat_at", { withTimezone: true }).notNull(),
  },
  (table) => [check("plt_worker_heartbeat_single_row", sql`${table.id} = 1`)],
);