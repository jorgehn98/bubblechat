CREATE TABLE "tol_http_tools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bot_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"url" text NOT NULL,
	"method" text NOT NULL,
	"headers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"input_schema" jsonb NOT NULL,
	"context_fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"timeout_ms" integer DEFAULT 10000 NOT NULL,
	"personal_data" boolean DEFAULT false NOT NULL,
	"record_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"last_error_code" text,
	"last_error_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tol_http_tools_name_check" CHECK ("tol_http_tools"."name" ~ '^[a-z][a-z0-9_]{0,47}$'),
	CONSTRAINT "tol_http_tools_description_check" CHECK (char_length("tol_http_tools"."description") between 1 and 2000),
	CONSTRAINT "tol_http_tools_method_check" CHECK ("tol_http_tools"."method" in ('POST', 'GET')),
	CONSTRAINT "tol_http_tools_timeout_check" CHECK ("tol_http_tools"."timeout_ms" between 1000 and 20000)
);
--> statement-breakpoint
CREATE INDEX "tol_http_tools_bot_idx" ON "tol_http_tools" USING btree ("bot_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tol_http_tools_bot_name_key" ON "tol_http_tools" USING btree ("bot_id","name");
--> statement-breakpoint
-- Written by hand: tools may not import the bots or clients schemas, so Drizzle does not know these keys.
ALTER TABLE "tol_http_tools" ADD CONSTRAINT "tol_http_tools_bot_id_bot_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bot_bots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tol_http_tools" ADD CONSTRAINT "tol_http_tools_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;
