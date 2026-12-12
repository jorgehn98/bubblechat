CREATE TABLE "cat_words" (
	"bot_id" uuid NOT NULL,
	"word" text NOT NULL,
	CONSTRAINT "cat_words_bot_id_word_pk" PRIMARY KEY("bot_id","word")
);
--> statement-breakpoint
ALTER TABLE "cat_catalogues" ADD COLUMN "words_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cat_words" ADD CONSTRAINT "cat_words_bot_id_cat_catalogues_bot_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."cat_catalogues"("bot_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cat_words_word_trgm_idx" ON "cat_words" USING gin ("word" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "cat_rows_search_head_trgm_idx" ON "cat_rows" USING gin ((left("search_text", 300)) gin_trgm_ops);