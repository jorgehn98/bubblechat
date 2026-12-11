ALTER TABLE "bot_bots" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "bot_bots" ADD COLUMN "provider_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bot_bots" ADD CONSTRAINT "bot_bots_provider_check" CHECK (("bot_bots"."provider" is null or char_length("bot_bots"."provider") between 1 and 129) and ("bot_bots"."provider" is not null or not "bot_bots"."provider_only"));
