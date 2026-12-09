import { sql } from "drizzle-orm";
import { bigint, check, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const pltAuditLog = pgTable(
  "plt_audit_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorType: text("actor_type", { enum: ["admin", "user", "system"] }).notNull(),
    actorId: text("actor_id").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    clientId: text("client_id"),
    action: text("action").notNull(),
    fields: text("fields").array().notNull().default(sql`'{}'::text[]`),
    // The one list of values the log keeps: which internal hosts a settings change added or removed.
    hostsAdded: text("hosts_added").array().notNull().default(sql`'{}'::text[]`),
    hostsRemoved: text("hosts_removed").array().notNull().default(sql`'{}'::text[]`),
  },
  (table) => [
    check("plt_audit_log_actor_type_check", sql`${table.actorType} in ('admin', 'user', 'system')`),
    index("plt_audit_log_at_idx").on(table.at, table.id),
    index("plt_audit_log_subject_at_idx").on(table.subjectType, table.subjectId, table.at, table.id),
    index("plt_audit_log_client_at_idx").on(table.clientId, table.at, table.id),
  ],
);