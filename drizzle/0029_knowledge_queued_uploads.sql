CREATE TABLE "kno_uploads" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"bytes" "bytea" NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kno_documents" DROP CONSTRAINT "kno_documents_status_check";--> statement-breakpoint
ALTER TABLE "kno_uploads" ADD CONSTRAINT "kno_uploads_document_id_kno_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."kno_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kno_documents" ADD CONSTRAINT "kno_documents_status_check" CHECK ("kno_documents"."status" in ('queued', 'processing', 'ready', 'failed'));