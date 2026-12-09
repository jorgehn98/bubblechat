CREATE TABLE "ana_analyses" (
	"conversation_id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"bot_id" text NOT NULL,
	"appearance_id" text NOT NULL,
	"analyzed_until" timestamp with time zone NOT NULL,
	"analyzed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"runs" integer DEFAULT 1 NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"summary_es" text,
	"summary_en" text,
	"intent" text,
	"topics" text[] DEFAULT '{}'::text[] NOT NULL,
	"sentiment" text,
	"resolution" text,
	"unanswered" text[] DEFAULT '{}'::text[] NOT NULL,
	"flag" text,
	"model" text NOT NULL,
	CONSTRAINT "ana_analyses_runs_check" CHECK ("ana_analyses"."runs" between 1 and 3),
	CONSTRAINT "ana_analyses_status_check" CHECK ("ana_analyses"."status" in ('done', 'failed')),
	CONSTRAINT "ana_analyses_result_check" CHECK (("ana_analyses"."status" = 'done' and "ana_analyses"."error_code" is null and "ana_analyses"."summary_es" is not null and "ana_analyses"."summary_en" is not null
        and "ana_analyses"."intent" is not null and "ana_analyses"."sentiment" is not null and "ana_analyses"."resolution" is not null)
        or ("ana_analyses"."status" = 'failed' and "ana_analyses"."error_code" ~ '^[a-z0-9_.-]{1,64}$' and "ana_analyses"."summary_es" is null and "ana_analyses"."summary_en" is null
        and "ana_analyses"."intent" is null and "ana_analyses"."sentiment" is null and "ana_analyses"."resolution" is null and "ana_analyses"."flag" is null
        and cardinality("ana_analyses"."topics") = 0 and cardinality("ana_analyses"."unanswered") = 0)),
	CONSTRAINT "ana_analyses_summary_check" CHECK (char_length("ana_analyses"."summary_es") <= 400 and char_length("ana_analyses"."summary_en") <= 400),
	CONSTRAINT "ana_analyses_intent_check" CHECK ("ana_analyses"."intent" in ('product_info', 'price', 'availability', 'order_status', 'technical', 'contact_request', 'complaint', 'other')),
	CONSTRAINT "ana_analyses_sentiment_check" CHECK ("ana_analyses"."sentiment" in ('negative', 'neutral', 'positive')),
	CONSTRAINT "ana_analyses_resolution_check" CHECK ("ana_analyses"."resolution" in ('resolved', 'unresolved', 'unclear')),
	CONSTRAINT "ana_analyses_flag_check" CHECK ("ana_analyses"."flag" in ('human_requested', 'complaint', 'abuse', 'bot_error', 'other')),
	CONSTRAINT "ana_analyses_lists_check" CHECK (cardinality("ana_analyses"."topics") <= 5 and cardinality("ana_analyses"."unanswered") <= 5
        and char_length(array_to_string("ana_analyses"."topics", '')) <= 200
        and char_length(array_to_string("ana_analyses"."unanswered", '')) <= 1000)
);
--> statement-breakpoint
CREATE TABLE "ana_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"model" text,
	"idle_minutes" smallint DEFAULT 30 NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ana_settings_single_row" CHECK ("ana_settings"."id" = 1),
	CONSTRAINT "ana_settings_idle_check" CHECK ("ana_settings"."idle_minutes" between 10 and 240)
);
--> statement-breakpoint
CREATE INDEX "ana_analyses_bot_analyzed_idx" ON "ana_analyses" USING btree ("bot_id","analyzed_at");--> statement-breakpoint
CREATE INDEX "ana_analyses_client_analyzed_idx" ON "ana_analyses" USING btree ("client_id","analyzed_at");