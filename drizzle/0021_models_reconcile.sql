CREATE TABLE "mdl_daily_actuals" (
	"client_id" text NOT NULL,
	"day" date NOT NULL,
	"model" text NOT NULL,
	"usage_usd" numeric(18, 12) NOT NULL,
	"requests" integer,
	"prompt_tokens" bigint,
	"completion_tokens" bigint,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mdl_daily_actuals_pkey" PRIMARY KEY("client_id","day","model"),
	CONSTRAINT "mdl_daily_actuals_usage_check" CHECK ("mdl_daily_actuals"."usage_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "mdl_reconciled_days" (
	"client_id" text NOT NULL,
	"day" date NOT NULL,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"estimate_usd" numeric(18, 12),
	"actual_usd" numeric(18, 12),
	"error_code" text,
	"fetched_at" timestamp with time zone,
	"cumulative_start_usd" numeric(18, 12),
	"cumulative_at" timestamp with time zone,
	"alerted_at" timestamp with time zone,
	CONSTRAINT "mdl_reconciled_days_pkey" PRIMARY KEY("client_id","day"),
	CONSTRAINT "mdl_reconciled_days_source_check" CHECK ("mdl_reconciled_days"."source" in ('activity', 'key_usage')),
	CONSTRAINT "mdl_reconciled_days_status_check" CHECK ("mdl_reconciled_days"."status" in ('open', 'ok', 'failed')),
	CONSTRAINT "mdl_reconciled_days_ok_check" CHECK ("mdl_reconciled_days"."status" <> 'ok' or "mdl_reconciled_days"."actual_usd" is not null),
	CONSTRAINT "mdl_reconciled_days_error_code_check" CHECK ("mdl_reconciled_days"."error_code" is null or "mdl_reconciled_days"."error_code" ~ '^[a-z][a-z0-9_.]{0,63}$')
);
--> statement-breakpoint
CREATE TABLE "mdl_spend_anomalies" (
	"bot_id" text NOT NULL,
	"client_id" text NOT NULL,
	"day" date NOT NULL,
	"spent_usd" numeric(18, 12) NOT NULL,
	"baseline_usd" numeric(18, 12) NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mdl_spend_anomalies_pkey" PRIMARY KEY("bot_id","day")
);
--> statement-breakpoint
ALTER TABLE "mdl_calls" ADD COLUMN "appearance_id" text;--> statement-breakpoint
ALTER TABLE "mdl_client_accounts" ADD COLUMN "key_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mdl_client_accounts" ADD COLUMN "disabled_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "mdl_spend_anomalies_updated_idx" ON "mdl_spend_anomalies" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "mdl_calls_started_idx" ON "mdl_calls" USING btree ("at") WHERE "mdl_calls"."outcome" = 'started';--> statement-breakpoint
CREATE INDEX "mdl_calls_pending_idx" ON "mdl_calls" USING btree ("at") WHERE "mdl_calls"."cost_state" = 'pending';--> statement-breakpoint
-- Keys already stored: their last write is the latest moment they can have been set, so at worst some days stay
-- unreconciled; a day is never reconciled with a key that did not exist then.
UPDATE "mdl_client_accounts" SET "key_set_at" = "updated_at" WHERE "key_enc" IS NOT NULL;--> statement-breakpoint
-- Accounts already off: their last write is when they were switched off.
UPDATE "mdl_client_accounts" SET "disabled_at" = "updated_at" WHERE "status" = 'disabled';
