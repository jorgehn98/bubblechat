CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "public"."plt_events" (
	"id" uuid PRIMARY KEY,
	"note" text DEFAULT 'insert into cnv_messages values (1)'
);
--> statement-breakpoint
CREATE INDEX "plt_events_note_idx" ON "plt_events" USING btree ("note");
/* update cnv_messages set id = null; */
