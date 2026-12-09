CREATE TABLE "led_forms" (
	"bot_id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"fields" jsonb NOT NULL,
	"retention_months" integer DEFAULT 24 NOT NULL,
	"webhook_url" text,
	"headers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"webhook_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "led_forms_retention_check" CHECK ("led_forms"."retention_months" between 1 and 120),
	CONSTRAINT "led_forms_webhook_check" CHECK (not "led_forms"."webhook_enabled" or "led_forms"."webhook_url" is not null)
);
--> statement-breakpoint
CREATE TABLE "led_leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bot_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"appearance_id" uuid NOT NULL,
	"language" text NOT NULL,
	"data" jsonb NOT NULL,
	"email_norm" text NOT NULL,
	"phone_norm" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"delivery" text DEFAULT 'none' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"delivered_revision" integer DEFAULT 0 NOT NULL,
	"delivered_at" timestamp with time zone,
	"last_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "led_leads_delivery_check" CHECK ("led_leads"."delivery" in ('none', 'pending', 'delivered', 'failed')),
	CONSTRAINT "led_leads_language_check" CHECK (char_length("led_leads"."language") <= 35),
	CONSTRAINT "led_leads_revision_check" CHECK ("led_leads"."revision" >= 1 and "led_leads"."delivered_revision" between 0 and "led_leads"."revision")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "led_leads_conversation_key" ON "led_leads" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "led_leads_client_created_idx" ON "led_leads" USING btree ("client_id","created_at","id");--> statement-breakpoint
CREATE INDEX "led_leads_bot_created_idx" ON "led_leads" USING btree ("bot_id","created_at","id");--> statement-breakpoint
CREATE INDEX "led_leads_email_norm_idx" ON "led_leads" USING btree ("email_norm");--> statement-breakpoint
CREATE INDEX "led_leads_phone_norm_idx" ON "led_leads" USING btree ("phone_norm");
--> statement-breakpoint
-- Written by hand: leads may not import the bots or clients schemas, so Drizzle does not know these keys.
-- There is deliberately none to conversations or appearances (LED-D2): leads outlive both.
ALTER TABLE "led_forms" ADD CONSTRAINT "led_forms_bot_id_bot_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bot_bots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "led_forms" ADD CONSTRAINT "led_forms_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "led_leads" ADD CONSTRAINT "led_leads_bot_id_bot_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bot_bots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "led_leads" ADD CONSTRAINT "led_leads_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;
