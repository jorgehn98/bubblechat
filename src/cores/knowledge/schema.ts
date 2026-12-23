import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  halfvec,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { EMBEDDING_DIMENSIONS, KNOWLEDGE_LIMITS } from "./internal/limits";

export const DOCUMENT_TYPES = ["text", "txt", "md", "pdf", "docx"] as const;
/** Stored statuses; `replacing` is derived on read. `queued`: a PDF or DOCX waiting for its text to be extracted (KNO-D2). */
export const STORED_STATUSES = ["queued", "processing", "ready", "failed"] as const;
export const WARNINGS = ["tables_lost", "images_lost", "content_lost", "hidden_text", "truncated"] as const;

const inList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  // A view over the same memory: a 20 MB file is not copied to be sent.
  toDriver: (value) => Buffer.from(value.buffer, value.byteOffset, value.byteLength),
  fromDriver: (value) => new Uint8Array(value),
});

// bot_id references bot_bots(id) and client_id references cli_clients(id): the foreign keys are written
// by hand in the migration, because a core may not import another core's schema.
// A bot without a row has the defaults: the agent searches, with the default embedding model and no reranker.
export const knoSettings = pgTable(
  "kno_settings",
  {
    botId: uuid("bot_id").primaryKey(),
    agentEnabled: boolean("agent_enabled").notNull().default(true),
    // The bot's embedding model (KNO-D6); null is EMBEDDING_MODEL. Its vectors must have EMBEDDING_DIMENSIONS.
    embeddingModel: text("embedding_model"),
    // The OpenRouter provider its embeddings pin (MDL-D27), preferred or alone; null lets OpenRouter choose.
    embeddingProvider: text("embedding_provider"),
    embeddingProviderOnly: boolean("embedding_provider_only").notNull().default(false),
    // The optional reranker of the search (KNO-D14), off by default.
    rerankEnabled: boolean("rerank_enabled").notNull().default(false),
    rerankModel: text("rerank_model"),
    rerankProvider: text("rerank_provider"),
    rerankProviderOnly: boolean("rerank_provider_only").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("kno_settings_embedding_provider_check", sql`not ${table.embeddingProviderOnly} or ${table.embeddingProvider} is not null`),
    check("kno_settings_rerank_provider_check", sql`not ${table.rerankProviderOnly} or ${table.rerankProvider} is not null`),
    check("kno_settings_rerank_model_check", sql`not ${table.rerankEnabled} or ${table.rerankModel} is not null`),
  ],
);

export const knoDocuments = pgTable(
  "kno_documents",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    botId: uuid("bot_id").notNull(),
    clientId: uuid("client_id").notNull(),
    name: text("name").notNull(),
    // NFC, trimmed, lowercase: replacement by name compares this (KNO-D5).
    nameKey: text("name_key").notNull(),
    type: text("type", { enum: DOCUMENT_TYPES }).notNull(),
    // The size of the uploaded file; null for pasted text. The file itself is never stored (KNO-D4).
    bytes: integer("bytes"),
    pages: integer("pages"),
    characters: integer("characters").notNull(),
    // The extracted text: what chunks are cut from, and what the panel previews.
    text: text("text").notNull(),
    // Offset in text where each PDF page starts.
    pageStarts: integer("page_starts").array(),
    status: text("status", { enum: STORED_STATUSES }).notNull().default("processing"),
    errorCode: text("error_code"),
    warnings: text("warnings").array().notNull().default(sql`'{}'::text[]`),
    // The ready document this one will replace once its chunks exist; the old one keeps answering until then.
    replacesId: uuid("replaces_id"),
    embeddingModel: text("embedding_model"),
    embeddingDimensions: integer("embedding_dimensions"),
    chunkCount: integer("chunk_count").notNull().default(0),
    ingestAttempts: integer("ingest_attempts").notNull().default(0),
    // The panel user who added it; no foreign key, the account may go away.
    createdBy: uuid("created_by"),
    // The ingest key that added it through the API (KNO-D15); no foreign key, the key may rotate or go away.
    // Mutually exclusive with created_by: a document has a panel author or an API key, never both.
    createdByKey: uuid("created_by_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("kno_documents_type_check", sql`${table.type} in (${inList(DOCUMENT_TYPES)})`),
    check("kno_documents_status_check", sql`${table.status} in (${inList(STORED_STATUSES)})`),
    check("kno_documents_name_check", sql`char_length(${table.name}) between 1 and ${sql.raw(String(KNOWLEDGE_LIMITS.nameChars))}`),
    check("kno_documents_name_key_check", sql`char_length(${table.nameKey}) between 1 and 400`),
    check("kno_documents_counts_check", sql`${table.characters} >= 0 and ${table.chunkCount} >= 0 and ${table.ingestAttempts} >= 0`),
    check("kno_documents_warnings_check", sql`${table.warnings} <@ array[${inList(WARNINGS)}]::text[]`),
    check("kno_documents_error_code_check", sql`${table.errorCode} is null or ${table.errorCode} ~ '^[a-z][a-z0-9_.]{0,63}$'`),
    check("kno_documents_ready_check", sql`${table.status} <> 'ready' or (${table.embeddingModel} is not null and ${table.embeddingDimensions} is not null)`),
    check("kno_documents_replaces_check", sql`${table.replacesId} is null or ${table.replacesId} <> ${table.id}`),
    check("kno_documents_author_check", sql`${table.createdBy} is null or ${table.createdByKey} is null`),
    // A name is taken once per bot: the replacement of a document is the only row allowed to share it.
    uniqueIndex("kno_documents_name_key_idx").on(table.botId, table.nameKey).where(sql`${table.replacesId} is null`),
    uniqueIndex("kno_documents_replaces_idx").on(table.replacesId),
    index("kno_documents_bot_created_idx").on(table.botId, table.createdAt, table.id),
    // The queued files of one ingest key (KNO-D15): counting the 20 allowed per key reads only its queued rows.
    index("kno_documents_queued_key_idx").on(table.createdByKey).where(sql`${table.status} = 'queued'`),
  ],
);

// An uploaded PDF or DOCX, kept only while its document is `queued`: the extraction job reads it and deletes it, and
// deleting the document deletes it too (KNO-D4).
export const knoUploads = pgTable("kno_uploads", {
  documentId: uuid("document_id")
    .primaryKey()
    .references(() => knoDocuments.id, { onDelete: "cascade" }),
  bytes: bytea("bytes").notNull(),
});

export const knoChunks = pgTable(
  "kno_chunks",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => knoDocuments.id, { onDelete: "cascade" }),
    botId: uuid("bot_id").notNull(),
    position: integer("position").notNull(),
    headingPath: text("heading_path").array().notNull().default(sql`'{}'::text[]`),
    page: integer("page"),
    content: text("content").notNull(),
    // Lowercase, no diacritics: normalizeSearchText applies the same to chunks and queries (KNO-D1).
    searchText: text("search_text").notNull(),
    searchTsv: tsvector("search_tsv").generatedAlwaysAs(sql`to_tsvector('simple', search_text)`),
    embeddingModel: text("embedding_model").notNull(),
    embedding: halfvec("embedding", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
  },
  (table) => [
    check("kno_chunks_position_check", sql`${table.position} >= 0 and (${table.page} is null or ${table.page} >= 1)`),
    index("kno_chunks_bot_document_idx").on(table.botId, table.documentId),
    // For `hasChunks` with a model: whether a bot has a chunk of its embedding model is answered from the index, never
    // by reading all of a large bot's chunks, as it would be while a reindex has none of that model.
    index("kno_chunks_bot_model_idx").on(table.botId, table.embeddingModel),
    index("kno_chunks_search_tsv_idx").using("gin", table.searchTsv),
    index("kno_chunks_embedding_hnsw_idx").using("hnsw", table.embedding.op("halfvec_cosine_ops")),
  ],
);
