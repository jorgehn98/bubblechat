CREATE TABLE "inf_project_tokens" (
	"project_id" text PRIMARY KEY NOT NULL,
	"environment_id" text NOT NULL,
	"token_enc" text NOT NULL,
	"status" text DEFAULT 'ready' NOT NULL,
	"synced_from" date,
	"synced_through" date,
	"last_sync_at" timestamp with time zone,
	"last_error_code" text,
	"reported_measurements" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inf_project_tokens_status_check" CHECK ("inf_project_tokens"."status" in ('ready', 'failed'))
);
