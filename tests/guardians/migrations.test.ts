import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { checkMigrations, readProjectFile, touchedBySql } from "./checks";
import { fixture, loadProject, repoRoot, unratcheted } from "./project";

const migrations = fixture("migrations");

describe("guardian 3: migrations", () => {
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
      ].toSorted(),
    );
  });

  it("reads each statement's target and ignores references, literals, comments and trigger or conflict clauses", () => {
    const sql = readFileSync(path.join(migrations.root, "drizzle/0001_conversations_init.sql"), "utf8");
    expect(touchedBySql(sql)).toEqual([
      { kind: "table", name: "cnv_messages" }, // CREATE TABLE
      { kind: "table", name: "cnv_messages" }, // ALTER TABLE … REFERENCES plt_events
      { kind: "table", name: "cnv_messages" }, // INSERT … ON CONFLICT DO UPDATE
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

  it("allows platform migrations to create extensions", () => {
    const violations = checkMigrations(migrations, readProjectFile(migrations));
    expect(violations.filter((v) => v.key.startsWith("drizzle/0000_platform_init.sql"))).toEqual([]);
  });
});