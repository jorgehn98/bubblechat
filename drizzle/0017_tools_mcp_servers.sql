CREATE TABLE "tol_mcp_servers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bot_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"prefix" text NOT NULL,
	"url" text NOT NULL,
	"headers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"timeout_ms" integer DEFAULT 10000 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"protocol_version" text,
	"server_name" text,
	"server_version" text,
	"tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"refreshed_at" timestamp with time zone,
	"last_error_code" text,
	"last_error_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tol_mcp_servers_prefix_check" CHECK ("tol_mcp_servers"."prefix" ~ '^[a-z][a-z0-9]{0,11}$'),
	CONSTRAINT "tol_mcp_servers_timeout_check" CHECK ("tol_mcp_servers"."timeout_ms" between 1000 and 20000)
);
--> statement-breakpoint
CREATE INDEX "tol_mcp_servers_bot_idx" ON "tol_mcp_servers" USING btree ("bot_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tol_mcp_servers_bot_prefix_key" ON "tol_mcp_servers" USING btree ("bot_id","prefix");
--> statement-breakpoint
-- Written by hand, as in 0014: tools may not import the bots or clients schemas, so Drizzle does not know these keys.
ALTER TABLE "tol_mcp_servers" ADD CONSTRAINT "tol_mcp_servers_bot_id_bot_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bot_bots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tol_mcp_servers" ADD CONSTRAINT "tol_mcp_servers_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;
