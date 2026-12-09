CREATE TABLE "mdl_bot_caps" (
	"bot_id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"monthly_usd" numeric(12, 4) NOT NULL,
	"notified_level" smallint DEFAULT 0 NOT NULL,
	"notified_month" date,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mdl_bot_caps_monthly_check" CHECK ("mdl_bot_caps"."monthly_usd" > 0),
	CONSTRAINT "mdl_bot_caps_level_check" CHECK ("mdl_bot_caps"."notified_level" in ('0', '80', '100'))
);
--> statement-breakpoint
CREATE TABLE "mdl_client_accounts" (
	"client_id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"workspace_id" text,
	"workspace_slug" text,
	"key_hash" text,
	"key_label" text,
	"key_enc" text,
	"status" text NOT NULL,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mdl_client_accounts_source_check" CHECK ("mdl_client_accounts"."source" in ('managed', 'manual')),
	CONSTRAINT "mdl_client_accounts_status_check" CHECK ("mdl_client_accounts"."status" in ('pending', 'ready', 'failed', 'disabled')),
	CONSTRAINT "mdl_client_accounts_ready_check" CHECK ("mdl_client_accounts"."status" <> 'ready' or "mdl_client_accounts"."key_enc" is not null),
	CONSTRAINT "mdl_client_accounts_error_code_check" CHECK ("mdl_client_accounts"."last_error_code" is null or "mdl_client_accounts"."last_error_code" ~ '^[a-z][a-z0-9_.]{0,63}$')
);
--> statement-breakpoint
CREATE INDEX "mdl_bot_caps_client_idx" ON "mdl_bot_caps" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mdl_client_accounts_workspace_slug_key" ON "mdl_client_accounts" USING btree ("workspace_slug");