import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// client_id references cli_clients(id): the foreign key is written by hand in the migration, because a core
// may not import another core's schema. It cascades, like the alerts key (ALR-D6).

// The ingest API key of each client (ING-D2): one row per client, revoked or not. Only the hash is stored.
export const ingEndpoints = pgTable("ing_endpoints", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  clientId: uuid("client_id").notNull().unique("ing_endpoints_client_key"),
  // Hex SHA-256 of the key.
  keyHash: text("key_hash").notNull().unique("ing_endpoints_key_hash_key"),
  // The first characters of the key, to recognise it in the panel.
  prefix: text("prefix").notNull(),
  // When the current key was made: regenerating resets it.
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});
