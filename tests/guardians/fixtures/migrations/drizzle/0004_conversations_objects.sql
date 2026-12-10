-- Allowed: the owner's own objects.
CREATE TYPE "public"."cnv_status" AS ENUM('open', 'closed');
CREATE OR REPLACE VIEW cnv_open AS SELECT * FROM cnv_messages;
CREATE SEQUENCE IF NOT EXISTS cnv_seq;
COMMENT ON TABLE cnv_messages IS E'it\'s ours; DELETE FROM plt_hidden';
INSERT INTO cnv_messages (id) VALUES (gen_random_uuid());
-- Violations: each statement below touches an object outside cnv_.
UPDATE plt_after_escape SET note = E'\'';
CREATE TRIGGER cnv_audit AFTER INSERT ON plt_events FOR EACH ROW EXECUTE FUNCTION cnv_f();
DROP TRIGGER IF EXISTS cnv_audit ON plt_events_two;
CREATE POLICY cnv_policy ON plt_policy_target FOR UPDATE USING (true);
CREATE OR REPLACE RULE cnv_rule AS ON INSERT TO plt_rule_target DO INSTEAD NOTHING;
DROP RULE cnv_rule ON plt_rule_drop;
COMMENT ON COLUMN public.plt_commented.note IS 'x';
ALTER TABLE cnv_messages RENAME TO plt_renamed;
MERGE INTO plt_merged USING cnv_messages ON true WHEN MATCHED THEN DO NOTHING;
CREATE MATERIALIZED VIEW plt_matview AS SELECT 1;
ALTER TYPE plt_status ADD VALUE 'x';
DROP SEQUENCE plt_seq;
CREATE VIEW plt_view AS SELECT 1;
