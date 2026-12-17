CREATE TABLE "bot_agent_versions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "bot_agent_versions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"bot_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"origin" text NOT NULL,
	"restored_from" bigint,
	"changed_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"settings" jsonb NOT NULL,
	CONSTRAINT "bot_agent_versions_actor_check" CHECK ("bot_agent_versions"."actor_type" in ('admin', 'system') and char_length("bot_agent_versions"."actor_id") between 1 and 128),
	CONSTRAINT "bot_agent_versions_origin_check" CHECK ("bot_agent_versions"."origin" in ('initial', 'created', 'updated', 'restored')),
	CONSTRAINT "bot_agent_versions_schema_version_check" CHECK ("bot_agent_versions"."schema_version" >= 1),
	CONSTRAINT "bot_agent_versions_settings_check" CHECK (jsonb_typeof("bot_agent_versions"."settings") = 'object')
);
--> statement-breakpoint
CREATE INDEX "bot_agent_versions_bot_created_idx" ON "bot_agent_versions" USING btree ("bot_id","created_at","id");--> statement-breakpoint
-- Written by hand: bot_id references bot_bots (another core's table, whose schema bots may not import); restored_from is a
-- self-reference of this same table that is kept beside it with its SET NULL action instead of declared in schema.ts.
ALTER TABLE "bot_agent_versions" ADD CONSTRAINT "bot_agent_versions_bot_id_bot_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bot_bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_agent_versions" ADD CONSTRAINT "bot_agent_versions_restored_from_bot_agent_versions_id_fk" FOREIGN KEY ("restored_from") REFERENCES "public"."bot_agent_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Seed every existing bot with a complete initial snapshot (BOT-D16), attributed to the migration.
INSERT INTO "bot_agent_versions" ("bot_id", "actor_type", "actor_id", "origin", "changed_fields", "schema_version", "settings")
SELECT
	b."id",
	'system',
	'migration',
	'initial',
	ARRAY['systemPrompt', 'model', 'fallbackModels', 'zdr', 'reasoningEffort', 'maxOutputTokens', 'turnTimeoutSeconds', 'toolTimeoutSeconds', 'maxSteps', 'maxToolCalls', 'historyMessages', 'mcpConcurrentCalls', 'provider', 'providerOnly', 'imageHosts']::text[],
	1,
	jsonb_build_object(
		'systemPrompt', b."system_prompt",
		'model', b."model",
		'fallbackModels', to_jsonb(b."fallback_models"),
		'zdr', b."zdr",
		'reasoningEffort', b."reasoning_effort",
		'maxOutputTokens', b."max_output_tokens",
		'turnTimeoutSeconds', b."turn_timeout_seconds",
		'toolTimeoutSeconds', b."tool_timeout_seconds",
		'maxSteps', b."max_steps",
		'maxToolCalls', b."max_tool_calls",
		'historyMessages', b."history_messages",
		'mcpConcurrentCalls', b."mcp_concurrent_calls",
		'provider', b."provider",
		'providerOnly', b."provider_only",
		'imageHosts', to_jsonb(b."image_hosts")
	)
FROM "bot_bots" AS b;