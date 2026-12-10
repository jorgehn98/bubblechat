CREATE TABLE "kno_chunks" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kno_chunks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"document_id" uuid NOT NULL,
	"bot_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"heading_path" text[] DEFAULT '{}'::text[] NOT NULL,
	"page" integer,
	"content" text NOT NULL,
	"search_text" text NOT NULL,
	"search_tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', search_text)) STORED,
	"embedding_model" text NOT NULL,
	"embedding" halfvec(1536) NOT NULL,
	CONSTRAINT "kno_chunks_position_check" CHECK ("kno_chunks"."position" >= 0 and ("kno_chunks"."page" is null or "kno_chunks"."page" >= 1))
);
--> statement-breakpoint
CREATE TABLE "kno_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bot_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"type" text NOT NULL,
	"bytes" integer,
	"pages" integer,
	"characters" integer NOT NULL,
	"text" text NOT NULL,
	"page_starts" integer[],
	"status" text DEFAULT 'processing' NOT NULL,
	"error_code" text,
	"warnings" text[] DEFAULT '{}'::text[] NOT NULL,
	"replaces_id" uuid,
	"embedding_model" text,
	"embedding_dimensions" integer,
	"chunk_count" integer DEFAULT 0 NOT NULL,
	"ingest_attempts" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kno_documents_type_check" CHECK ("kno_documents"."type" in ('text', 'txt', 'md', 'pdf', 'docx')),
	CONSTRAINT "kno_documents_status_check" CHECK ("kno_documents"."status" in ('processing', 'ready', 'failed')),
	CONSTRAINT "kno_documents_name_check" CHECK (char_length("kno_documents"."name") between 1 and 200),
	CONSTRAINT "kno_documents_name_key_check" CHECK (char_length("kno_documents"."name_key") between 1 and 400),
	CONSTRAINT "kno_documents_counts_check" CHECK ("kno_documents"."characters" >= 0 and "kno_documents"."chunk_count" >= 0 and "kno_documents"."ingest_attempts" >= 0),
	CONSTRAINT "kno_documents_warnings_check" CHECK ("kno_documents"."warnings" <@ array['tables_lost', 'images_lost', 'truncated']::text[]),
	CONSTRAINT "kno_documents_error_code_check" CHECK ("kno_documents"."error_code" is null or "kno_documents"."error_code" ~ '^[a-z][a-z0-9_.]{0,63}$'),
	CONSTRAINT "kno_documents_ready_check" CHECK ("kno_documents"."status" <> 'ready' or ("kno_documents"."embedding_model" is not null and "kno_documents"."embedding_dimensions" is not null)),
	CONSTRAINT "kno_documents_replaces_check" CHECK ("kno_documents"."replaces_id" is null or "kno_documents"."replaces_id" <> "kno_documents"."id")
);
--> statement-breakpoint
CREATE TABLE "kno_settings" (
	"bot_id" uuid PRIMARY KEY NOT NULL,
	"agent_enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kno_chunks" ADD CONSTRAINT "kno_chunks_document_id_kno_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."kno_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kno_chunks_bot_document_idx" ON "kno_chunks" USING btree ("bot_id","document_id");--> statement-breakpoint
CREATE INDEX "kno_chunks_search_tsv_idx" ON "kno_chunks" USING gin ("search_tsv");--> statement-breakpoint
CREATE INDEX "kno_chunks_embedding_hnsw_idx" ON "kno_chunks" USING hnsw ("embedding" halfvec_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "kno_documents_name_key_idx" ON "kno_documents" USING btree ("bot_id","name_key") WHERE "kno_documents"."replaces_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "kno_documents_replaces_idx" ON "kno_documents" USING btree ("replaces_id");--> statement-breakpoint
CREATE INDEX "kno_documents_bot_created_idx" ON "kno_documents" USING btree ("bot_id","created_at","id");
--> statement-breakpoint
-- Written by hand: knowledge may not import the bots or clients schemas, and Drizzle cannot draw a
-- foreign key from a column to its own table without the type cycle; none of these appear in the snapshot.
ALTER TABLE "kno_settings" ADD CONSTRAINT "kno_settings_bot_id_bot_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bot_bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kno_documents" ADD CONSTRAINT "kno_documents_bot_id_bot_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bot_bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kno_documents" ADD CONSTRAINT "kno_documents_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Deleting the replaced document, when the new version is ready, clears the link (KNO-D5).
ALTER TABLE "kno_documents" ADD CONSTRAINT "kno_documents_replaces_id_kno_documents_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."kno_documents"("id") ON DELETE set null ON UPDATE no action;
