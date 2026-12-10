-- A prepared import held its parsed file in one jsonb value; it now keeps the rows in cat_import_rows.
-- The ones that exist cannot be applied without them and expire within the hour anyway.
DELETE FROM "cat_imports" WHERE "status" = 'prepared';--> statement-breakpoint
CREATE TABLE "cat_import_rows" (
	"import_id" uuid NOT NULL,
	"line" integer NOT NULL,
	"cells" jsonb NOT NULL,
	"ref_norm" text,
	"err" smallint,
	"dup" boolean DEFAULT false NOT NULL,
	"action" smallint,
	"row_id" uuid,
	CONSTRAINT "cat_import_rows_import_id_line_pk" PRIMARY KEY("import_id","line"),
	CONSTRAINT "cat_import_rows_line_check" CHECK ("cat_import_rows"."line" >= 1),
	CONSTRAINT "cat_import_rows_err_check" CHECK ("cat_import_rows"."err" is null or "cat_import_rows"."err" in (1, 2)),
	CONSTRAINT "cat_import_rows_action_check" CHECK (("cat_import_rows"."action" is null and "cat_import_rows"."row_id" is null) or ("cat_import_rows"."action" = 1 and "cat_import_rows"."row_id" is null) or ("cat_import_rows"."action" = 2 and "cat_import_rows"."row_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "cat_imports" DROP CONSTRAINT "cat_imports_id_unique";--> statement-breakpoint
ALTER TABLE "cat_imports" DROP CONSTRAINT "cat_imports_status_check";--> statement-breakpoint
ALTER TABLE "cat_imports" DROP CONSTRAINT "cat_imports_pkey";--> statement-breakpoint
ALTER TABLE "cat_imports" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "cat_imports" ALTER COLUMN "status" SET DEFAULT 'staging';--> statement-breakpoint
ALTER TABLE "cat_imports" ADD COLUMN "ref_index" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cat_imports" ALTER COLUMN "ref_index" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "cat_imports" DROP COLUMN "rows";--> statement-breakpoint
ALTER TABLE "cat_imports" ADD CONSTRAINT "cat_imports_status_check" CHECK ("cat_imports"."status" in ('staging', 'prepared', 'applied'));--> statement-breakpoint
ALTER TABLE "cat_import_rows" ADD CONSTRAINT "cat_import_rows_import_id_cat_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."cat_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cat_import_rows_ref_idx" ON "cat_import_rows" USING btree ("import_id","ref_norm") WHERE "cat_import_rows"."ref_norm" is not null;--> statement-breakpoint
CREATE INDEX "cat_import_rows_flagged_idx" ON "cat_import_rows" USING btree ("import_id","line") WHERE "cat_import_rows"."err" is not null or "cat_import_rows"."dup";--> statement-breakpoint
CREATE INDEX "cat_import_rows_action_idx" ON "cat_import_rows" USING btree ("import_id","action","line") WHERE "cat_import_rows"."action" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "cat_imports_one_per_bot_uidx" ON "cat_imports" USING btree ("bot_id") WHERE "cat_imports"."status" <> 'staging';--> statement-breakpoint
CREATE INDEX "cat_imports_bot_idx" ON "cat_imports" USING btree ("bot_id");
