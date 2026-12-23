import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { HEAD_CHARS } from "./internal/limits";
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
    /**
     * The version whose rows' price, category and searched text the application derived (CAT-D19). Every write of 1.0.6
     * or later sets it with the version. The startup job of 1.0.6 to 1.1.0 reads it; since 1.1.1 it reads `price_version`.
     */
    derivedVersion: integer("derived_version").notNull().default(0),
    /**
     * The version whose rows' words are in `cat_words` (CAT-D9). Every write of 1.0.7 or later sets it with the version;
     * 1.0.6 and older do not know the table, so the startup job rebuilds the words of what they wrote, and of every
     * catalogue once (it starts at 0).
     */
    wordsVersion: integer("words_version").notNull().default(0),
    /**
     * The version whose rows' derived values were read by the rules for prices of 1.1.1 or later (CAT-D19). Older releases
     * do not know it, so the startup job derives again what they wrote, and every catalogue once (it starts at 0).
     * `derived_version` cannot tell, since those releases set it too; it is still written for a rollback to them.
     */
    priceVersion: integer("price_version").notNull().default(0),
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
    /** The value of the price column read as a number (CAT-D19); null without a price column or a price the cell can be read as. */
    price: numeric("price"),
    /** The value of the category column, folded; null without one. */
    categoryNorm: text("category_norm"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("cat_rows_bot_ref_norm_uidx").on(table.botId, table.refNorm),
    index("cat_rows_search_text_trgm_idx").using("gin", table.searchText.op("gin_trgm_ops")),
    index("cat_rows_ref_compact_trgm_idx").using("gin", table.refCompact.op("gin_trgm_ops")),
    // The start of the searched text, which the fuzzy tiers of the agent's search compare with (CAT-D9): over the whole
    // text, the trigrams of a word no row has are in almost every row of a long one, and each was compared whole.
    // The expression must stay the one `searchHead` writes, or the planner does not use the index.
    index("cat_rows_search_head_trgm_idx").using("gin", sql`(left(${table.searchText}, ${sql.raw(String(HEAD_CHARS))})) gin_trgm_ops`),
    index("cat_rows_bot_price_idx").on(table.botId, table.price),
    check("cat_rows_ref_check", sql`char_length(${table.refNorm}) between 1 and 200 and char_length(${table.ref}) between 1 and 200`),
  ],
);

/**
 * The words of the start of each row's searched text, per bot (CAT-D9): what a word of a query that no row contains is
 * compared with, as a typo. Some hundreds of words and the references for thousands of rows, where comparing the word
 * with every row's text took most of the 3 s a search may run. Rebuilt whole by every write of the catalogue
 * (`refreshWords`).
 */
export const catWords = pgTable(
  "cat_words",
  {
    botId: uuid("bot_id")
      .notNull()
      .references(() => catCatalogues.botId, { onDelete: "cascade" }),
    word: text("word").notNull(),
  },
  (table) => [primaryKey({ columns: [table.botId, table.word] }), index("cat_words_word_trgm_idx").using("gin", table.word.op("gin_trgm_ops"))],
);

export interface StoredFile {
  name: string;
  encoding: "utf-8" | "windows-1252";
  delimiter: "," | ";" | "\t";
  lines: number;
  columns: number;
}

/**
 * The imports of a bot: at most one prepared or applied (the next preview replaces it), and any number being
 * staged by an upload that has not finished. A staging import is private to the request that reads the file:
 * nobody has its id, and the sweep deletes it when its hour passes.
 */
export const catImports = pgTable(
  "cat_imports",
  {
    /** What the panel names; a new preview gets a new one. */
    id: uuid("id").primaryKey(),
    botId: uuid("bot_id")
      .notNull()
      .references(() => catCatalogues.botId, { onDelete: "cascade" }),
    file: jsonb("file").$type<StoredFile>().notNull(),
    headers: jsonb("headers").$type<string[]>().notNull(),
    options: jsonb("options").$type<ImportOptions>().notNull(),
    /** The header the staged references were read from (the index in `headers`); the preview recomputes them when the reference column changes. */
    refIndex: integer("ref_index").notNull(),
    /** What `getImport` returns besides the id, status, staleness and result; empty while staging. */
    preview: jsonb("preview").$type<Record<string, unknown>>().notNull(),
    baseVersion: integer("base_version").notNull(),
    status: text("status", { enum: ["staging", "prepared", "applied"] }).notNull().default("staging"),
    result: jsonb("result").$type<{ counts: ImportCounts; durationMs: number; appliedAt: string }>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("cat_imports_one_per_bot_uidx").on(table.botId).where(sql`${table.status} <> 'staging'`),
    index("cat_imports_bot_idx").on(table.botId),
    check("cat_imports_status_check", sql`${table.status} in ('staging', 'prepared', 'applied')`),
    check("cat_imports_result_check", sql`(${table.status} = 'applied') = (${table.result} is not null)`),
  ],
);

/**
 * The parsed rows of an import, in the order of the file. They are written in batches while the file is read,
 * read back in pages by the diff and the apply, and deleted with their import: nothing here is ever loaded whole.
 */
export const catImportRows = pgTable(
  "cat_import_rows",
  {
    importId: uuid("import_id")
      .notNull()
      .references(() => catImports.id, { onDelete: "cascade" }),
    /** 1-based physical line of the record. */
    line: integer("line").notNull(),
    /** The cells as cleaned for storage, one string per column of the file that the line has. */
    cells: jsonb("cells").$type<string[]>().notNull(),
    /** The normalised reference (a long one is replaced by `LONG_REF_PREFIX` and its hash, see `classifyRow` in `internal/diff.ts`); null for a line without reference. */
    refNorm: text("ref_norm"),
    /** A `STAGED_ERRORS` value, or null. */
    err: smallint("err"),
    /** The reference appears on another line of the file after normalising. */
    dup: boolean("dup").notNull().default(false),
    /** A `STAGED_ACTIONS` value once the diff has run: the rows left unchanged have none. */
    action: smallint("action"),
    /** The catalogue row an update rewrites. */
    rowId: uuid("row_id"),
  },
  (table) => [
    primaryKey({ columns: [table.importId, table.line] }),
    index("cat_import_rows_ref_idx").on(table.importId, table.refNorm).where(sql`${table.refNorm} is not null`),
    index("cat_import_rows_flagged_idx").on(table.importId, table.line).where(sql`${table.err} is not null or ${table.dup}`),
    index("cat_import_rows_action_idx").on(table.importId, table.action, table.line).where(sql`${table.action} is not null`),
    check("cat_import_rows_line_check", sql`${table.line} >= 1`),
    check("cat_import_rows_err_check", sql`${table.err} is null or ${table.err} in (1, 2)`),
    check(
      "cat_import_rows_action_check",
      sql`(${table.action} is null and ${table.rowId} is null) or (${table.action} = 1 and ${table.rowId} is null) or (${table.action} = 2 and ${table.rowId} is not null)`,
    ),
  ],
);
