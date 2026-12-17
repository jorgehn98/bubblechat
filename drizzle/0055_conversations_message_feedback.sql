ALTER TABLE "cnv_messages" ADD COLUMN "ref" text;--> statement-breakpoint
ALTER TABLE "cnv_messages" ADD COLUMN "feedback" text;--> statement-breakpoint
ALTER TABLE "cnv_messages" ADD COLUMN "feedback_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "cnv_messages_conversation_ref_key" ON "cnv_messages" USING btree ("conversation_id","ref") WHERE "cnv_messages"."ref" is not null;--> statement-breakpoint
ALTER TABLE "cnv_messages" ADD CONSTRAINT "cnv_messages_ref_check" CHECK ("cnv_messages"."ref" is null or ("cnv_messages"."role" = 'assistant' and "cnv_messages"."ref" ~ '^[A-Za-z0-9_-]{32}$'));--> statement-breakpoint
ALTER TABLE "cnv_messages" ADD CONSTRAINT "cnv_messages_feedback_check" CHECK (("cnv_messages"."feedback" is null) = ("cnv_messages"."feedback_at" is null) and ("cnv_messages"."feedback" is null or ("cnv_messages"."role" = 'assistant' and "cnv_messages"."feedback" in ('positive', 'negative'))));