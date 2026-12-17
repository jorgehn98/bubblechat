CREATE TABLE "ing_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"key_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "ing_endpoints_client_key" UNIQUE("client_id"),
	CONSTRAINT "ing_endpoints_key_hash_key" UNIQUE("key_hash")
);--> statement-breakpoint
-- Written by hand: ingest may not import the clients schema, so Drizzle does not know this key.
-- It cascades (ING-D6): a client's key has no use without the client.
ALTER TABLE "ing_endpoints" ADD CONSTRAINT "ing_endpoints_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE cascade ON UPDATE no action;
