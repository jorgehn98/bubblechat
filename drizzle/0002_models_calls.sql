CREATE TABLE "mdl_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"turn_id" uuid NOT NULL,
	"step" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"client_id" text NOT NULL,
	"bot_id" text NOT NULL,
	"conversation_id" text,
	"purpose" text NOT NULL,
	"key_mode" text NOT NULL,
	"model_requested" text NOT NULL,
	"model_used" text,
	"provider_name" text,
	"generation_id" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" numeric(18, 12),
	"outcome" text NOT NULL,
	"cost_state" text NOT NULL,
	"error_code" text,
	"settled_at" timestamp with time zone,
	CONSTRAINT "mdl_calls_turn_step_key" UNIQUE("turn_id","step"),
	CONSTRAINT "mdl_calls_generation_id_key" UNIQUE("generation_id"),
	CONSTRAINT "mdl_calls_step_check" CHECK ("mdl_calls"."step" >= 0),
	CONSTRAINT "mdl_calls_purpose_check" CHECK ("mdl_calls"."purpose" in ('chat', 'analytics', 'embedding')),
	CONSTRAINT "mdl_calls_key_mode_check" CHECK ("mdl_calls"."key_mode" in ('instance', 'client')),
	CONSTRAINT "mdl_calls_outcome_check" CHECK ("mdl_calls"."outcome" in ('started', 'completed', 'aborted', 'failed')),
	CONSTRAINT "mdl_calls_cost_state_check" CHECK ("mdl_calls"."cost_state" in ('known', 'pending', 'unavailable')),
	CONSTRAINT "mdl_calls_cost_check" CHECK (("mdl_calls"."cost_usd" is null or "mdl_calls"."cost_usd" >= 0) and ("mdl_calls"."cost_state" <> 'known' or "mdl_calls"."cost_usd" is not null))
);
--> statement-breakpoint
CREATE INDEX "mdl_calls_client_at_idx" ON "mdl_calls" USING btree ("client_id","at");--> statement-breakpoint
CREATE INDEX "mdl_calls_bot_at_idx" ON "mdl_calls" USING btree ("bot_id","at");--> statement-breakpoint
CREATE INDEX "mdl_calls_conversation_idx" ON "mdl_calls" USING btree ("conversation_id");