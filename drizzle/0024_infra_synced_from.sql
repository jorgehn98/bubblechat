ALTER TABLE "inf_connection" ADD COLUMN "synced_from" date;--> statement-breakpoint
-- A connection that already synced: the oldest usage stored is the best evidence of where its backfill started.
UPDATE "inf_connection" SET "synced_from" = (SELECT min("day") FROM "inf_usage_daily");
