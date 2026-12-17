ALTER TABLE "mdl_calls" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "mdl_calls" ADD COLUMN "first_token_ms" integer;--> statement-breakpoint
-- NOT VALID: every existing row has both timing columns null, so there is nothing to scan. New rows are checked as usual.
ALTER TABLE "mdl_calls" ADD CONSTRAINT "mdl_calls_duration_check" CHECK ("mdl_calls"."duration_ms" is null or "mdl_calls"."duration_ms" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "mdl_calls" ADD CONSTRAINT "mdl_calls_first_token_check" CHECK ("mdl_calls"."first_token_ms" is null or ("mdl_calls"."duration_ms" is not null and "mdl_calls"."first_token_ms" >= 0 and "mdl_calls"."first_token_ms" <= "mdl_calls"."duration_ms")) NOT VALID;