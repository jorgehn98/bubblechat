CREATE TABLE "acc_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "acc_rate_limit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL,
	CONSTRAINT "acc_rate_limit_key_key" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "acc_session" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" uuid NOT NULL,
	CONSTRAINT "acc_session_token_key" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "acc_user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"client_id" uuid,
	"must_change_password" boolean DEFAULT true NOT NULL,
	"disabled_at" timestamp with time zone,
	"password_failures" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "acc_user_email_key" UNIQUE("email"),
	CONSTRAINT "acc_user_role_check" CHECK ("acc_user"."role" in ('admin', 'user')),
	CONSTRAINT "acc_user_client_check" CHECK (("acc_user"."role" = 'admin') = ("acc_user"."client_id" is null)),
	CONSTRAINT "acc_user_email_lower_check" CHECK ("acc_user"."email" = lower("acc_user"."email"))
);
--> statement-breakpoint
CREATE TABLE "acc_verification" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "acc_account" ADD CONSTRAINT "acc_account_user_id_acc_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."acc_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acc_session" ADD CONSTRAINT "acc_session_user_id_acc_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."acc_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Written by hand: access may not import the clients schema, so Drizzle does not know this key.
ALTER TABLE "acc_user" ADD CONSTRAINT "acc_user_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "acc_account_user_idx" ON "acc_account" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "acc_account_provider_key" ON "acc_account" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "acc_session_user_idx" ON "acc_session" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "acc_user_single_admin" ON "acc_user" USING btree ("role") WHERE "acc_user"."role" = 'admin';--> statement-breakpoint
CREATE INDEX "acc_user_client_created_idx" ON "acc_user" USING btree ("client_id","created_at","id");--> statement-breakpoint
CREATE INDEX "acc_verification_identifier_idx" ON "acc_verification" USING btree ("identifier");