import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { CatalogueColumn, ImportCounts, ImportOptions } from "./internal/types";

// bot_id and client_id of cat_catalogues reference bot_bots(id) and cli_clients(id): the foreign keys
// are written by hand in the migration because a core may not import another core's schema.
export const catCatalogues = pgTable(
  "cat_catalogues",
  {
    botId: uuid("bot_id").primaryKey(),
    /** Copied from the bot at creation: a bot never changes client. */
    clientId: uuid("client_id").notNull(),
    columns: jsonb("columns").$type<CatalogueColumn[]>().notNull().default(sql`'[]'::jsonb`),
    /** The key of the reference column; null until the first import. */
    refKey: text("ref_key"),
    /** Rises with every write, under the bot's advisory lock. */
    version: integer("version").notNull().default(0),
    agentEnabled: boolean("agent_enabled").notNull().default(true),
    lastImportAt: timestamp("last_import_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("cat_catalogues_version_check", sql`${table.version} >= 0`),
    check("cat_catalogues_ref_key_check", sql`(${table.refKey} is null) = (jsonb_array_length(${table.columns}) = 0)`),
  ],
);

export const catRows = pgTable(
  "cat_rows",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    botId: uuid("bot_id")
      .notNull()
      .references(() => catCatalogues.botId, { onDelete: "cascade" }),
    /** The reference as written. */
    ref: text("ref").notNull(),
    /** NFKC, lowercase, spaces collapsed: unique per bot. */
    refNorm: text("ref_norm").notNull(),
    /** Letters and digits only, accents removed: for partial and typo-tolerant matches. */
    refCompact: text("ref_compact").notNull(),
    /** Non-empty values by column key, the reference included. */
    data: jsonb("data").$type<Record<string, string>>().notNull(),
    contentHash: text("content_hash").notNull(),
    /** Values of the searchable columns, folded: computed by the application, not generated. */
    searchText: text("search_text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("cat_rows_bot_ref_norm_uidx").on(table.botId, table.refNorm),
    index("cat_rows_search_text_trgm_idx").using("gin", table.searchText.op("gin_trgm_ops")),
    index("cat_rows_ref_compact_trgm_idx").using("gin", table.refCompact.op("gin_trgm_ops")),
    check("cat_rows_ref_check", sql`char_length(${table.refNorm}) between 1 and 200 and char_length(${table.ref}) between 1 and 200`),
  ],
);

export interface StoredFile {
  name: string;
  encoding: "utf-8" | "windows-1252";
  delimiter: "," | ";" | "\t";
  lines: number;
  columns: number;
}

/** One prepared (or applied) import per bot: the next preview replaces it. */
export const catImports = pgTable(
  "cat_imports",
  {
    botId: uuid("bot_id")
      .primaryKey()
      .references(() => catCatalogues.botId, { onDelete: "cascade" }),
    /** What the panel names; a new preview gets a new one. */
    id: uuid("id").notNull().unique(),
    file: jsonb("file").$type<StoredFile>().notNull(),
    headers: jsonb("headers").$type<string[]>().notNull(),
    /** The parsed rows, as the diff reads them; emptied once applied. */
    rows: jsonb("rows").$type<Array<{ line: number; cells: string[] }>>().notNull(),
    options: jsonb("options").$type<ImportOptions>().notNull(),
    /** What `getImport` returns besides the id, status, staleness and result. */
    preview: jsonb("preview").$type<Record<string, unknown>>().notNull(),
    baseVersion: integer("base_version").notNull(),
    status: text("status", { enum: ["prepared", "applied"] }).notNull().default("prepared"),
    result: jsonb("result").$type<{ counts: ImportCounts; durationMs: number; appliedAt: string }>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check("cat_imports_status_check", sql`${table.status} in ('prepared', 'applied')`),
    check("cat_imports_result_check", sql`(${table.status} = 'applied') = (${table.result} is not null)`),
  ],
);
