ALTER TABLE "kno_documents" DROP CONSTRAINT "kno_documents_warnings_check";--> statement-breakpoint
-- NOT VALID: the old list is a subset of this one, so no existing row can break it and there is nothing to scan while
-- the table is locked. New rows are checked as usual.
ALTER TABLE "kno_documents" ADD CONSTRAINT "kno_documents_warnings_check" CHECK ("kno_documents"."warnings" <@ array['tables_lost', 'images_lost', 'content_lost', 'hidden_text', 'truncated']::text[]) NOT VALID;