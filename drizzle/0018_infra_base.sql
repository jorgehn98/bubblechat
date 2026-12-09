CREATE TABLE "inf_client_links" (
	"client_id" uuid NOT NULL,
	"project_id" text NOT NULL,
	"service_id" text DEFAULT '' NOT NULL,
	CONSTRAINT "inf_client_links_project_id_service_id_pk" PRIMARY KEY("project_id","service_id")
);
--> statement-breakpoint
CREATE TABLE "inf_client_sources" (
	"client_id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"manual_amount" numeric(12, 2),
	"manual_currency" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inf_client_sources_kind_check" CHECK ("inf_client_sources"."kind" in ('railway', 'manual')),
	CONSTRAINT "inf_client_sources_manual_check" CHECK (("inf_client_sources"."kind" = 'manual' and "inf_client_sources"."manual_amount" >= 0 and "inf_client_sources"."manual_currency" in ('EUR', 'USD'))
        or ("inf_client_sources"."kind" = 'railway' and "inf_client_sources"."manual_amount" is null and "inf_client_sources"."manual_currency" is null))
);
--> statement-breakpoint
CREATE TABLE "inf_connection" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"token_enc" text NOT NULL,
	"workspace_id" text NOT NULL,
	"status" text DEFAULT 'ready' NOT NULL,
	"synced_through" date,
	"last_sync_at" timestamp with time zone,
	"last_error_code" text,
	"reported_measurements" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inf_connection_id_check" CHECK ("inf_connection"."id" = 1),
	CONSTRAINT "inf_connection_status_check" CHECK ("inf_connection"."status" in ('ready', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "inf_prices" (
	"measurement" text NOT NULL,
	"usd_per_unit" numeric(16, 12) NOT NULL,
	"effective_from" date NOT NULL,
	CONSTRAINT "inf_prices_measurement_effective_from_pk" PRIMARY KEY("measurement","effective_from"),
	CONSTRAINT "inf_prices_usd_check" CHECK ("inf_prices"."usd_per_unit" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inf_projects" (
	"project_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"services" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inf_usage_daily" (
	"day" date NOT NULL,
	"project_id" text NOT NULL,
	"service_id" text DEFAULT '' NOT NULL,
	"measurement" text NOT NULL,
	"quantity" numeric(20, 8) NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inf_usage_daily_day_project_id_service_id_measurement_pk" PRIMARY KEY("day","project_id","service_id","measurement"),
	CONSTRAINT "inf_usage_daily_quantity_check" CHECK ("inf_usage_daily"."quantity" >= 0)
);
--> statement-breakpoint
CREATE INDEX "inf_client_links_client_idx" ON "inf_client_links" USING btree ("client_id");
--> statement-breakpoint
-- Written by hand, as in 0014: infra may not import the clients schema, so Drizzle does not know these keys.
ALTER TABLE "inf_client_sources" ADD CONSTRAINT "inf_client_sources_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inf_client_links" ADD CONSTRAINT "inf_client_links_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
-- The published Railway prices (decision 0013), a month being 43,200 minutes: per vCPU-minute, per GB-minute and per
-- GB of egress. numeric(16,12) rounds the divisions to 12 decimals. 1970-01-01 gives the backfill a price (INF-D7).
INSERT INTO "inf_prices" ("measurement", "usd_per_unit", "effective_from") VALUES
	('CPU_USAGE', 20::numeric / 43200, '1970-01-01'),
	('MEMORY_USAGE_GB', 10::numeric / 43200, '1970-01-01'),
	('DISK_USAGE_GB', 0.15::numeric / 43200, '1970-01-01'),
	('BACKUP_USAGE_GB', 0.15::numeric / 43200, '1970-01-01'),
	('NETWORK_TX_GB', 0.05, '1970-01-01');
