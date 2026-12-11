ALTER TABLE "mdl_calls" DROP CONSTRAINT "mdl_calls_purpose_check";--> statement-breakpoint
-- NOT VALID: every existing row already passed the old check, whose list is a subset of this one, so there is nothing
-- to scan. A VALIDATE here would not help: the migrator applies pending migrations in one transaction, which keeps the
-- ACCESS EXCLUSIVE lock of this ALTER until it commits, so the scan would run under it. New rows are checked as usual.
ALTER TABLE "mdl_calls" ADD CONSTRAINT "mdl_calls_purpose_check" CHECK ("mdl_calls"."purpose" in ('chat', 'analytics', 'embedding', 'rerank')) NOT VALID;