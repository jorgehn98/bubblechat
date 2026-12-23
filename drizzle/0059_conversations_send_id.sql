ALTER TABLE "cnv_messages" ADD COLUMN "send_id" text;--> statement-breakpoint
ALTER TABLE "cnv_messages" ADD COLUMN "send_attempt" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "cnv_messages_conversation_send_key" ON "cnv_messages" USING btree ("conversation_id","send_id","role") WHERE "cnv_messages"."send_id" is not null;--> statement-breakpoint
-- NOT VALID: both columns are new and null in every existing row, which passes both checks, so there is nothing to scan
-- under the lock (see 0036). New rows are checked as usual.
ALTER TABLE "cnv_messages" ADD CONSTRAINT "cnv_messages_send_id_check" CHECK ("cnv_messages"."send_id" is null or "cnv_messages"."send_id" ~ '^[0-9a-f]{32}$') NOT VALID;--> statement-breakpoint
ALTER TABLE "cnv_messages" ADD CONSTRAINT "cnv_messages_send_attempt_check" CHECK (("cnv_messages"."send_attempt" is not null) = ("cnv_messages"."role" = 'user' and "cnv_messages"."send_id" is not null) and ("cnv_messages"."send_attempt" is null or "cnv_messages"."send_attempt" >= 1)) NOT VALID;