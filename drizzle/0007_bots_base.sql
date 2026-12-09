CREATE TABLE "bot_bots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"system_prompt" text NOT NULL,
	"model" text NOT NULL,
	"fallback_models" text[] DEFAULT '{}'::text[] NOT NULL,
	"zdr" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bot_bots_status_check" CHECK ("bot_bots"."status" in ('active', 'paused')),
	CONSTRAINT "bot_bots_name_check" CHECK (char_length("bot_bots"."name") between 1 and 120),
	CONSTRAINT "bot_bots_prompt_check" CHECK (char_length("bot_bots"."system_prompt") between 1 and 20000),
	CONSTRAINT "bot_bots_fallbacks_check" CHECK (cardinality("bot_bots"."fallback_models") <= 3 and not ("bot_bots"."model" = any("bot_bots"."fallback_models")))
);
--> statement-breakpoint
-- Written by hand: bots may not import the clients schema, so Drizzle does not know this key.
ALTER TABLE "bot_bots" ADD CONSTRAINT "bot_bots_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bot_bots_client_created_idx" ON "bot_bots" USING btree ("client_id","created_at","id");--> statement-breakpoint
CREATE INDEX "bot_bots_created_idx" ON "bot_bots" USING btree ("created_at","id");