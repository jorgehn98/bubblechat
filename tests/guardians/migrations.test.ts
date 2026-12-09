import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { checkMigrations, readProjectFile, touchedBySql } from "./checks";
import { fixture, loadProject, programTimeoutMs, repoRoot, unratcheted } from "./project";

const migrations = fixture("migrations");

describe("guardian 3: migrations", { timeout: programTimeoutMs }, () => {
  it("finds no unratcheted violation in the repository", () => {
    const repo = loadProject(repoRoot);
    expect(unratcheted(repo, checkMigrations(repo, readProjectFile(repo)))).toEqual([]);
  });

  it("reports bad names, unknown owners, extensions outside platform and foreign tables and indexes", () => {
    const file = "drizzle/0001_conversations_init.sql";
    expect(checkMigrations(migrations, readProjectFile(migrations)).map((v) => v.key).toSorted()).toEqual(
      [
        "drizzle/bad-name.sql [name]",
        "drizzle/0002_ghost_init.sql [unknown-owner]",
        "drizzle/0003_app_seed.sql -> plt_events [foreign-table]",
        `${file} -> Cnv_Mixed [foreign-table]`,
        `${file} -> pg_trgm [extension]`,
        `${file} -> plt_audit [foreign-table]`,
        `${file} -> plt_events [foreign-table]`,
        `${file} -> plt_events_note_idx [foreign-index]`,
        `${file} -> plt_heartbeat [foreign-table]`,
        `${file} -> plt_legacy [foreign-table]`,
        ...[
          "plt_after_escape [foreign-table]",
          "plt_events [foreign-table]",
          "plt_events_two [foreign-table]",
          "plt_policy_target [foreign-table]",
          "plt_rule_target [foreign-table]",
          "plt_rule_drop [foreign-table]",
          "plt_commented [foreign-table]",
          "plt_renamed [foreign-table]",
          "plt_merged [foreign-table]",
          "plt_matview [foreign-view]",
          "plt_status [foreign-type]",
          "plt_seq [foreign-sequence]",
          "plt_view [foreign-view]",
        ].map((rest) => `drizzle/0004_conversations_objects.sql -> ${rest}`),
      ].toSorted(),
    );
  });

  it("reads each statement's target and ignores references, literals, comments and trigger or conflict clauses", () => {
    const sql = readFileSync(path.join(migrations.root, "drizzle/0001_conversations_init.sql"), "utf8");
    expect(touchedBySql(sql)).toEqual([
      { kind: "table", name: "cnv_messages" }, // CREATE TABLE
      { kind: "table", name: "cnv_messages" }, // ALTER TABLE … REFERENCES plt_events
      { kind: "table", name: "cnv_messages" }, // INSERT … ON CONFLICT DO UPDATE
      { kind: "table", name: "cnv_messages" }, // CREATE TRIGGER … ON cnv_messages
      { kind: "table", name: "plt_events" }, // UPDATE
      { kind: "table", name: "plt_events" }, // DELETE FROM ONLY "public"."plt_events"
      { kind: "table", name: "plt_events" }, // CREATE UNIQUE INDEX … ON plt_events
      { kind: "table", name: "cnv_old" }, // DROP TABLE a, b
      { kind: "table", name: "plt_legacy" },
      { kind: "table", name: "plt_audit" }, // TRUNCATE TABLE
      { kind: "table", name: "Cnv_Mixed" }, // quoted identifiers keep their case
      { kind: "extension", name: "pg_trgm" },
      { kind: "table", name: "plt_heartbeat" }, // inside a dollar-quoted DO body
      { kind: "index", name: "plt_events_note_idx" }, // DROP INDEX
    ]);
  });

  it("reads triggers, policies, rules, comments, renames, merges, types, views and sequences, and escape strings", () => {
    const sql = readFileSync(path.join(migrations.root, "drizzle/0004_conversations_objects.sql"), "utf8");
    expect(touchedBySql(sql)).toEqual([
      { kind: "type", name: "cnv_status" },
      { kind: "view", name: "cnv_open" },
      { kind: "sequence", name: "cnv_seq" },
      { kind: "table", name: "cnv_messages" }, // COMMENT ON TABLE, whose E'…\'…' string hides plt_hidden
      { kind: "table", name: "cnv_messages" }, // INSERT
      { kind: "table", name: "plt_after_escape" }, // still read after an escape string
      { kind: "table", name: "plt_events" }, // CREATE TRIGGER … ON
      { kind: "table", name: "plt_events_two" }, // DROP TRIGGER … ON
      { kind: "table", name: "plt_policy_target" }, // CREATE POLICY … ON (its FOR UPDATE is not a statement)
      { kind: "table", name: "plt_rule_target" }, // CREATE RULE … TO
      { kind: "table", name: "plt_rule_drop" }, // DROP RULE … ON
      { kind: "table", name: "plt_commented" }, // COMMENT ON COLUMN schema.table.column
      { kind: "table", name: "cnv_messages" }, // ALTER TABLE … RENAME TO: both names
      { kind: "table", name: "plt_renamed" },
      { kind: "table", name: "plt_merged" }, // MERGE INTO
      { kind: "view", name: "plt_matview" },
      { kind: "type", name: "plt_status" },
      { kind: "sequence", name: "plt_seq" },
      { kind: "view", name: "plt_view" },
    ]);
  });

  it("allows platform migrations to create extensions", () => {
    const violations = checkMigrations(migrations, readProjectFile(migrations));
    expect(violations.filter((v) => v.key.startsWith("drizzle/0000_platform_init.sql"))).toEqual([]);
  });
});