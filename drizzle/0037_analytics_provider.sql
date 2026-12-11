ALTER TABLE "ana_settings" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "ana_settings" ADD COLUMN "provider_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ana_settings" ADD CONSTRAINT "ana_settings_provider_only_check" CHECK (not "ana_settings"."provider_only" or "ana_settings"."provider" is not null);