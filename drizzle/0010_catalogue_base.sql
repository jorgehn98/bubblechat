CREATE TABLE "cat_catalogues" (
	"bot_id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"columns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ref_key" text,
	"version" integer DEFAULT 0 NOT NULL,
	"agent_enabled" boolean DEFAULT true NOT NULL,
	"last_import_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cat_catalogues_version_check" CHECK ("cat_catalogues"."version" >= 0),
	CONSTRAINT "cat_catalogues_ref_key_check" CHECK (("cat_catalogues"."ref_key" is null) = (jsonb_array_length("cat_catalogues"."columns") = 0))
);
--> statement-breakpoint
CREATE TABLE "cat_imports" (
	"bot_id" uuid PRIMARY KEY NOT NULL,
	"id" uuid NOT NULL,
	"file" jsonb NOT NULL,
	"headers" jsonb NOT NULL,
	"rows" jsonb NOT NULL,
	"options" jsonb NOT NULL,
	"preview" jsonb NOT NULL,
	"base_version" integer NOT NULL,
	"status" text DEFAULT 'prepared' NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cat_imports_id_unique" UNIQUE("id"),
	CONSTRAINT "cat_imports_status_check" CHECK ("cat_imports"."status" in ('prepared', 'applied')),
	CONSTRAINT "cat_imports_result_check" CHECK (("cat_imports"."status" = 'applied') = ("cat_imports"."result" is not null))
);
--> statement-breakpoint
CREATE TABLE "cat_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bot_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"ref_norm" text NOT NULL,
	"ref_compact" text NOT NULL,
	"data" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"search_text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cat_rows_ref_check" CHECK (char_length("cat_rows"."ref_norm") between 1 and 200 and char_length("cat_rows"."ref") between 1 and 200)
);
--> statement-breakpoint
-- Written by hand: catalogue may not import the bots or clients schemas, so Drizzle does not know these keys.
ALTER TABLE "cat_catalogues" ADD CONSTRAINT "cat_catalogues_bot_id_bot_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bot_bots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cat_catalogues" ADD CONSTRAINT "cat_catalogues_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cat_imports" ADD CONSTRAINT "cat_imports_bot_id_cat_catalogues_bot_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."cat_catalogues"("bot_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cat_rows" ADD CONSTRAINT "cat_rows_bot_id_cat_catalogues_bot_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."cat_catalogues"("bot_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cat_rows_bot_ref_norm_uidx" ON "cat_rows" USING btree ("bot_id","ref_norm");--> statement-breakpoint
CREATE INDEX "cat_rows_search_text_trgm_idx" ON "cat_rows" USING gin ("search_text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "cat_rows_ref_compact_trgm_idx" ON "cat_rows" USING gin ("ref_compact" gin_trgm_ops);