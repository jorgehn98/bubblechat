ALTER TABLE "bot_bots" DROP CONSTRAINT "bot_bots_prompt_check";--> statement-breakpoint
ALTER TABLE "bot_bots" ADD COLUMN "reasoning_effort" text;--> statement-breakpoint
ALTER TABLE "bot_bots" ADD COLUMN "max_output_tokens" integer;--> statement-breakpoint
ALTER TABLE "bot_bots" ADD COLUMN "turn_timeout_seconds" integer;--> statement-breakpoint
ALTER TABLE "bot_bots" ADD COLUMN "tool_timeout_seconds" integer;--> statement-breakpoint
ALTER TABLE "bot_bots" ADD COLUMN "max_steps" integer;--> statement-breakpoint
ALTER TABLE "bot_bots" ADD COLUMN "max_tool_calls" integer;--> statement-breakpoint
ALTER TABLE "bot_bots" ADD COLUMN "history_messages" integer;--> statement-breakpoint
ALTER TABLE "bot_bots" ADD CONSTRAINT "bot_bots_reasoning_effort_check" CHECK ("bot_bots"."reasoning_effort" is null or "bot_bots"."reasoning_effort" in ('max', 'xhigh', 'high', 'medium', 'low', 'minimal', 'none'));--> statement-breakpoint
ALTER TABLE "bot_bots" ADD CONSTRAINT "bot_bots_output_tokens_check" CHECK ("bot_bots"."max_output_tokens" is null or "bot_bots"."max_output_tokens" between 100 and 200000);--> statement-breakpoint
ALTER TABLE "bot_bots" ADD CONSTRAINT "bot_bots_turn_timeout_check" CHECK ("bot_bots"."turn_timeout_seconds" is null or "bot_bots"."turn_timeout_seconds" between 5 and 3600);--> statement-breakpoint
ALTER TABLE "bot_bots" ADD CONSTRAINT "bot_bots_tool_timeout_check" CHECK ("bot_bots"."tool_timeout_seconds" is null or "bot_bots"."tool_timeout_seconds" between 1 and 600);--> statement-breakpoint
ALTER TABLE "bot_bots" ADD CONSTRAINT "bot_bots_max_steps_check" CHECK ("bot_bots"."max_steps" is null or "bot_bots"."max_steps" between 2 and 100);--> statement-breakpoint
ALTER TABLE "bot_bots" ADD CONSTRAINT "bot_bots_history_messages_check" CHECK ("bot_bots"."history_messages" is null or "bot_bots"."history_messages" between 1 and 1000);--> statement-breakpoint
ALTER TABLE "bot_bots" ADD CONSTRAINT "bot_bots_max_tool_calls_check" CHECK ("bot_bots"."max_tool_calls" is null or "bot_bots"."max_tool_calls" between 1 and 100);--> statement-breakpoint
ALTER TABLE "bot_bots" ADD CONSTRAINT "bot_bots_prompt_check" CHECK (char_length("bot_bots"."system_prompt") between 1 and 200000);