CREATE TABLE "bil_client_pricing" (
	"client_id" text PRIMARY KEY NOT NULL,
	"monthly_fee" numeric(12, 2),
	"margin_pct" numeric(6, 2),
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bil_client_pricing_monthly_fee_check" CHECK ("bil_client_pricing"."monthly_fee" between 0 and 1000000),
	CONSTRAINT "bil_client_pricing_margin_pct_check" CHECK ("bil_client_pricing"."margin_pct" between -100 and 1000),
	CONSTRAINT "bil_client_pricing_not_empty_check" CHECK ("bil_client_pricing"."monthly_fee" is not null or "bil_client_pricing"."margin_pct" is not null)
);
--> statement-breakpoint
CREATE TABLE "bil_fx_rates" (
	"day" date PRIMARY KEY NOT NULL,
	"usd_per_eur" numeric(10, 4) NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bil_fx_rates_positive_check" CHECK ("bil_fx_rates"."usd_per_eur" > 0)
);
--> statement-breakpoint
CREATE TABLE "bil_month_closes" (
	"client_id" text NOT NULL,
	"month" date NOT NULL,
	"revision" integer NOT NULL,
	"currency" text NOT NULL,
	"fee" numeric(14, 2) NOT NULL,
	"infra" numeric(14, 2) NOT NULL,
	"ai" numeric(14, 2) NOT NULL,
	"commission" numeric(14, 2) NOT NULL,
	"margin" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"fee_pct" numeric(5, 2) NOT NULL,
	"margin_pct" numeric(6, 2) NOT NULL,
	"reconciled_days" integer NOT NULL,
	"days_in_month" integer NOT NULL,
	"fx_last_day" date,
	"breakdown" jsonb NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" text NOT NULL,
	"closed_by_user" text,
	CONSTRAINT "bil_month_closes_pkey" PRIMARY KEY("client_id","month","revision"),
	CONSTRAINT "bil_month_closes_month_check" CHECK (extract(day from "bil_month_closes"."month") = 1),
	CONSTRAINT "bil_month_closes_revision_check" CHECK ("bil_month_closes"."revision" >= 1),
	CONSTRAINT "bil_month_closes_currency_check" CHECK ("bil_month_closes"."currency" in ('EUR', 'USD')),
	CONSTRAINT "bil_month_closes_closed_by_check" CHECK ("bil_month_closes"."closed_by" in ('job', 'admin')),
	CONSTRAINT "bil_month_closes_closed_by_user_check" CHECK (("bil_month_closes"."closed_by" = 'admin') = ("bil_month_closes"."closed_by_user" is not null)),
	CONSTRAINT "bil_month_closes_days_check" CHECK ("bil_month_closes"."days_in_month" between 28 and 31 and "bil_month_closes"."reconciled_days" between 0 and "bil_month_closes"."days_in_month"),
	CONSTRAINT "bil_month_closes_total_check" CHECK ("bil_month_closes"."total" = "bil_month_closes"."fee" + "bil_month_closes"."infra" + "bil_month_closes"."ai" + "bil_month_closes"."commission" + "bil_month_closes"."margin")
);
--> statement-breakpoint
CREATE TABLE "bil_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"currency" text DEFAULT 'EUR' NOT NULL,
	"openrouter_fee_pct" numeric(5, 2) DEFAULT '5.50' NOT NULL,
	"default_monthly_fee" numeric(12, 2) DEFAULT '0' NOT NULL,
	"default_margin_pct" numeric(6, 2) DEFAULT '0' NOT NULL,
	"taxes" text DEFAULT 'excluded' NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bil_settings_single_row" CHECK ("bil_settings"."id" = 1),
	CONSTRAINT "bil_settings_currency_check" CHECK ("bil_settings"."currency" in ('EUR', 'USD')),
	CONSTRAINT "bil_settings_taxes_check" CHECK ("bil_settings"."taxes" in ('excluded', 'included')),
	CONSTRAINT "bil_settings_fee_pct_check" CHECK ("bil_settings"."openrouter_fee_pct" between 0 and 100),
	CONSTRAINT "bil_settings_monthly_fee_check" CHECK ("bil_settings"."default_monthly_fee" between 0 and 1000000),
	CONSTRAINT "bil_settings_margin_pct_check" CHECK ("bil_settings"."default_margin_pct" between -100 and 1000)
);
--> statement-breakpoint
CREATE FUNCTION "bil_month_closes_append_only"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'bil_month_closes is append-only' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "bil_month_closes_append_only" BEFORE UPDATE OR DELETE ON "bil_month_closes" FOR EACH ROW EXECUTE FUNCTION "bil_month_closes_append_only"();
