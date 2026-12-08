CREATE TABLE "cnv_messages" (
	"id" uuid PRIMARY KEY,
	"event_id" uuid REFERENCES "public"."plt_events" ("id") ON UPDATE CASCADE ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE cnv_messages ADD CONSTRAINT cnv_messages_event_fk FOREIGN KEY (event_id) REFERENCES plt_events (id);
INSERT INTO cnv_messages (id) VALUES ('00000000-0000-0000-0000-000000000000')
	ON CONFLICT (id) DO UPDATE SET id = excluded.id;
CREATE TRIGGER cnv_touch AFTER INSERT OR UPDATE ON cnv_messages FOR EACH ROW EXECUTE FUNCTION cnv_touch();
-- Violations: every statement below touches objects outside cnv_.
UPDATE plt_events SET note = 'x';
DELETE FROM ONLY "public"."plt_events";
CREATE UNIQUE INDEX IF NOT EXISTS cnv_events_note_idx ON plt_events (note);
DROP TABLE IF EXISTS cnv_old, plt_legacy CASCADE;
TRUNCATE TABLE plt_audit;
ALTER TABLE "Cnv_Mixed" ADD COLUMN x int;
CREATE EXTENSION pg_trgm;
DO $$ BEGIN INSERT INTO plt_heartbeat (id) VALUES (gen_random_uuid()); END $$;
DROP INDEX plt_events_note_idx;
