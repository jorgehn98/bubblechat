CREATE TABLE "ins_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"panel_name" text,
	"accent" text,
	"logo" "bytea",
	"logo_type" text,
	"logo_updated_at" timestamp with time zone,
	"source_url" text,
	"internal_hosts" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ins_settings_single_row" CHECK ("ins_settings"."id" = 1),
	CONSTRAINT "ins_settings_logo_check" CHECK (("ins_settings"."logo" is null) = ("ins_settings"."logo_type" is null) and ("ins_settings"."logo" is null) = ("ins_settings"."logo_updated_at" is null)),
	CONSTRAINT "ins_settings_logo_type_check" CHECK ("ins_settings"."logo_type" in ('image/png', 'image/jpeg', 'image/webp'))
);
