CREATE TABLE "cnv_bot_settings" (
	"bot_id" text PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"retention_months" smallint DEFAULT 12 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cnv_bot_settings_retention_check" CHECK ("cnv_bot_settings"."retention_months" between 1 and 120)
);
--> statement-breakpoint
CREATE TABLE "cnv_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"bot_id" text NOT NULL,
	"appearance_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"language" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_message_at" timestamp with time zone,
	CONSTRAINT "cnv_conversations_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "cnv_conversations_expiry_check" CHECK ("cnv_conversations"."expires_at" > "cnv_conversations"."created_at"),
	CONSTRAINT "cnv_conversations_token_hash_check" CHECK ("cnv_conversations"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "cnv_conversations_language_check" CHECK (char_length("cnv_conversations"."language") <= 35 and "cnv_conversations"."language" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$')
);
--> statement-breakpoint
CREATE TABLE "cnv_messages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cnv_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"text" text NOT NULL,
	"complete" boolean DEFAULT true NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cnv_messages_role_check" CHECK ("cnv_messages"."role" in ('user', 'assistant')),
	CONSTRAINT "cnv_messages_text_check" CHECK (char_length("cnv_messages"."text") <= 50000),
	CONSTRAINT "cnv_messages_text_not_empty_check" CHECK (char_length("cnv_messages"."text") >= 1),
	CONSTRAINT "cnv_messages_user_text_check" CHECK ("cnv_messages"."role" <> 'user' or char_length("cnv_messages"."text") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "cnv_messages" ADD CONSTRAINT "cnv_messages_conversation_id_cnv_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."cnv_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Written by hand: conversations may not import the clients schema, so Drizzle does not know these keys.
ALTER TABLE "cnv_conversations" ADD CONSTRAINT "cnv_conversations_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cnv_bot_settings" ADD CONSTRAINT "cnv_bot_settings_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cnv_conversations_client_last_message_idx" ON "cnv_conversations" USING btree ("client_id","last_message_at","id");--> statement-breakpoint
CREATE INDEX "cnv_conversations_bot_created_idx" ON "cnv_conversations" USING btree ("bot_id","created_at");--> statement-breakpoint
CREATE INDEX "cnv_conversations_last_message_idx" ON "cnv_conversations" USING btree ("last_message_at","id");--> statement-breakpoint
CREATE INDEX "cnv_messages_conversation_idx" ON "cnv_messages" USING btree ("conversation_id","id");