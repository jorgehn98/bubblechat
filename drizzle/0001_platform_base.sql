CREATE TABLE "plt_audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "plt_audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"client_id" text,
	"action" text NOT NULL,
	"fields" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "plt_audit_log_actor_type_check" CHECK ("plt_audit_log"."actor_type" in ('admin', 'user', 'system'))
);
--> statement-breakpoint
CREATE TABLE "plt_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "plt_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"level" text NOT NULL,
	"code" text NOT NULL,
	"client_id" text,
	"subject_type" text,
	"subject_id" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "plt_events_level_check" CHECK ("plt_events"."level" in ('info', 'warn', 'error'))
);
--> statement-breakpoint
CREATE TABLE "plt_worker_heartbeat" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"beat_at" timestamp with time zone NOT NULL,
	CONSTRAINT "plt_worker_heartbeat_single_row" CHECK ("plt_worker_heartbeat"."id" = 1)
);
--> statement-breakpoint
CREATE INDEX "plt_audit_log_at_idx" ON "plt_audit_log" USING btree ("at","id");--> statement-breakpoint
CREATE INDEX "plt_audit_log_subject_at_idx" ON "plt_audit_log" USING btree ("subject_type","subject_id","at","id");--> statement-breakpoint
CREATE INDEX "plt_audit_log_client_at_idx" ON "plt_audit_log" USING btree ("client_id","at","id");--> statement-breakpoint
CREATE INDEX "plt_events_at_idx" ON "plt_events" USING btree ("at","id");--> statement-breakpoint
CREATE INDEX "plt_events_client_at_idx" ON "plt_events" USING btree ("client_id","at","id");