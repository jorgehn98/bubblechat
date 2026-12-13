CREATE TABLE "alr_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"bot_id" uuid,
	"level" text NOT NULL,
	"source" text NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"url" text,
	"declared_at" timestamp with time zone,
	"fingerprint" text NOT NULL,
	"hour" timestamp with time zone DEFAULT date_trunc('hour', now(), 'UTC') NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"occurrences" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "alr_alerts_level_check" CHECK ("alr_alerts"."level" in ('info', 'warn', 'error')),
	CONSTRAINT "alr_alerts_occurrences_check" CHECK ("alr_alerts"."occurrences" >= 1),
	CONSTRAINT "alr_alerts_length_check" CHECK (char_length("alr_alerts"."source") between 1 and 100 and char_length("alr_alerts"."title") between 1 and 200
        and coalesce(char_length("alr_alerts"."detail"), 0) <= 4000 and coalesce(char_length("alr_alerts"."url"), 0) <= 2000)
);
--> statement-breakpoint
CREATE TABLE "alr_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"key_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_received_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "alr_endpoints_client_key" UNIQUE("client_id"),
	CONSTRAINT "alr_endpoints_key_hash_key" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "alr_alerts_group_key" ON "alr_alerts" USING btree ("fingerprint","hour");--> statement-breakpoint
CREATE INDEX "alr_alerts_received_idx" ON "alr_alerts" USING btree ("received_at");--> statement-breakpoint
-- Written by hand: alerts may not import the clients or bots schemas, so Drizzle does not know these keys.
-- They cascade (ALR-D6): a client's key and alerts, or a bot's alerts, have no use without them.
ALTER TABLE "alr_endpoints" ADD CONSTRAINT "alr_endpoints_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alr_alerts" ADD CONSTRAINT "alr_alerts_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alr_alerts" ADD CONSTRAINT "alr_alerts_bot_id_bot_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bot_bots"("id") ON DELETE cascade ON UPDATE no action;
