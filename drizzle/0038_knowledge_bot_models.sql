ALTER TABLE "kno_settings" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "kno_settings" ADD COLUMN "embedding_provider" text;--> statement-breakpoint
ALTER TABLE "kno_settings" ADD COLUMN "embedding_provider_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kno_settings" ADD COLUMN "rerank_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kno_settings" ADD COLUMN "rerank_model" text;--> statement-breakpoint
ALTER TABLE "kno_settings" ADD COLUMN "rerank_provider" text;--> statement-breakpoint
ALTER TABLE "kno_settings" ADD COLUMN "rerank_provider_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kno_settings" ADD CONSTRAINT "kno_settings_embedding_provider_check" CHECK (not "kno_settings"."embedding_provider_only" or "kno_settings"."embedding_provider" is not null);--> statement-breakpoint
ALTER TABLE "kno_settings" ADD CONSTRAINT "kno_settings_rerank_provider_check" CHECK (not "kno_settings"."rerank_provider_only" or "kno_settings"."rerank_provider" is not null);--> statement-breakpoint
ALTER TABLE "kno_settings" ADD CONSTRAINT "kno_settings_rerank_model_check" CHECK (not "kno_settings"."rerank_enabled" or "kno_settings"."rerank_model" is not null);