ALTER TABLE "app_appearances" ADD COLUMN "proactive_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app_appearances" ADD COLUMN "proactive_trigger" text DEFAULT 'after_delay' NOT NULL;--> statement-breakpoint
ALTER TABLE "app_appearances" ADD COLUMN "proactive_delay_seconds" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "app_appearances" ADD CONSTRAINT "app_appearances_proactive_trigger_check" CHECK ("app_appearances"."proactive_trigger" in ('after_delay', 'idle'));--> statement-breakpoint
ALTER TABLE "app_appearances" ADD CONSTRAINT "app_appearances_proactive_delay_seconds_check" CHECK ("app_appearances"."proactive_delay_seconds" between 0 and 300);