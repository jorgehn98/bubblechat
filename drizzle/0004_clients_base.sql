CREATE TABLE "cli_clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "cli_clients_status_check" CHECK ("cli_clients"."status" in ('active', 'archived')),
	CONSTRAINT "cli_clients_archived_at_check" CHECK (("cli_clients"."status" = 'archived') = ("cli_clients"."archived_at" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "cli_clients_name_key" ON "cli_clients" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "cli_clients_created_idx" ON "cli_clients" USING btree ("created_at","id");