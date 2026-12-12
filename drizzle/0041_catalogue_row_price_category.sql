ALTER TABLE "cat_catalogues" ADD COLUMN "derived_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cat_rows" ADD COLUMN "price" numeric;--> statement-breakpoint
ALTER TABLE "cat_rows" ADD COLUMN "category_norm" text;--> statement-breakpoint
CREATE INDEX "cat_rows_bot_price_idx" ON "cat_rows" USING btree ("bot_id","price");