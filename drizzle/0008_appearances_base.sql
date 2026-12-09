CREATE TABLE "app_appearances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bot_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"domains" text[] NOT NULL,
	"accent" text NOT NULL,
	"theme" text NOT NULL,
	"position" text NOT NULL,
	"radius" text DEFAULT 'lg' NOT NULL,
	"languages" text[] DEFAULT '{es,en}'::text[] NOT NULL,
	"texts" jsonb NOT NULL,
	"powered_by_mode" text DEFAULT 'inherit' NOT NULL,
	"powered_by_name" text,
	"powered_by_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_appearances_name_check" CHECK (char_length("app_appearances"."name") between 1 and 80),
	CONSTRAINT "app_appearances_domains_check" CHECK (cardinality("app_appearances"."domains") between 1 and 20),
	CONSTRAINT "app_appearances_accent_check" CHECK ("app_appearances"."accent" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "app_appearances_theme_check" CHECK ("app_appearances"."theme" in ('light', 'dark', 'auto')),
	CONSTRAINT "app_appearances_position_check" CHECK ("app_appearances"."position" in ('left', 'right')),
	CONSTRAINT "app_appearances_radius_check" CHECK ("app_appearances"."radius" in ('sm', 'md', 'lg')),
	CONSTRAINT "app_appearances_powered_by_mode_check" CHECK ("app_appearances"."powered_by_mode" in ('inherit', 'override', 'hide')),
	CONSTRAINT "app_appearances_powered_by_check" CHECK (("app_appearances"."powered_by_mode" = 'override') = ("app_appearances"."powered_by_name" is not null and "app_appearances"."powered_by_url" is not null))
);
--> statement-breakpoint
CREATE TABLE "app_defaults" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"powered_by_name" text,
	"powered_by_url" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_defaults_single_row" CHECK ("app_defaults"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "app_images" (
	"appearance_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"bytes" "bytea",
	"type" text,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_images_appearance_id_kind_pk" PRIMARY KEY("appearance_id","kind"),
	CONSTRAINT "app_images_kind_check" CHECK ("app_images"."kind" in ('logo', 'avatar')),
	CONSTRAINT "app_images_type_check" CHECK ("app_images"."type" in ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "app_images_bytes_check" CHECK (("app_images"."bytes" is null) = ("app_images"."type" is null))
);
--> statement-breakpoint
ALTER TABLE "app_images" ADD CONSTRAINT "app_images_appearance_id_app_appearances_id_fk" FOREIGN KEY ("appearance_id") REFERENCES "public"."app_appearances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Written by hand: appearances may not import the bots or clients schemas, so Drizzle does not know these keys.
ALTER TABLE "app_appearances" ADD CONSTRAINT "app_appearances_bot_id_bot_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bot_bots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_appearances" ADD CONSTRAINT "app_appearances_client_id_cli_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."cli_clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_appearances_bot_created_idx" ON "app_appearances" USING btree ("bot_id","created_at","id");