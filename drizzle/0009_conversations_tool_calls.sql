CREATE TABLE "cnv_tool_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"turn_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"code" text,
	"duration_ms" integer NOT NULL,
	"input" jsonb,
	"result_count" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cnv_tool_calls_name_check" CHECK ("cnv_tool_calls"."name" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "cnv_tool_calls_status_check" CHECK ("cnv_tool_calls"."status" in ('ok', 'error')),
	CONSTRAINT "cnv_tool_calls_code_check" CHECK ("cnv_tool_calls"."code" is null or "cnv_tool_calls"."code" ~ '^[a-z0-9_.-]{1,64}$'),
	CONSTRAINT "cnv_tool_calls_error_code_check" CHECK (("cnv_tool_calls"."status" = 'error') = ("cnv_tool_calls"."code" is not null)),
	CONSTRAINT "cnv_tool_calls_duration_check" CHECK ("cnv_tool_calls"."duration_ms" >= 0),
	CONSTRAINT "cnv_tool_calls_input_check" CHECK ("cnv_tool_calls"."input" is null or octet_length("cnv_tool_calls"."input"::text) <= 16000),
	CONSTRAINT "cnv_tool_calls_result_count_check" CHECK ("cnv_tool_calls"."result_count" is null or "cnv_tool_calls"."result_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "cnv_tool_calls" ADD CONSTRAINT "cnv_tool_calls_conversation_id_cnv_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."cnv_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cnv_tool_calls_conversation_idx" ON "cnv_tool_calls" USING btree ("conversation_id","at","id");