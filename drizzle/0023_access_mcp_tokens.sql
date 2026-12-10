CREATE TABLE "acc_mcp_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"personal_data" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "acc_mcp_tokens_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "acc_mcp_tokens_name_check" CHECK (char_length("acc_mcp_tokens"."name") between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "acc_mcp_tokens" ADD CONSTRAINT "acc_mcp_tokens_created_by_acc_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."acc_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "acc_mcp_tokens_active_idx" ON "acc_mcp_tokens" USING btree ("expires_at") WHERE "acc_mcp_tokens"."revoked_at" is null;