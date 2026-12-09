import { describe, expect, it } from "vitest";

import { checkTables, schemaObjects } from "./checks";
import { fixture, loadProject, programTimeoutMs, repoRoot, unratcheted } from "./project";

describe("guardian 2: tables", { timeout: programTimeoutMs }, () => {
  it("finds no unratcheted violation in the repository", () => {
    const repo = loadProject(repoRoot);
    expect(unratcheted(repo, checkTables(repo))).toEqual([]);
  });

  it("reports foreign prefixes, names declared twice, unsupported declarations and schema imports", () => {
    expect(checkTables(fixture("tables")).map((v) => v.key).toSorted()).toEqual(
      [
        "src/cores/alpha/index.ts -> src/platform/schema.ts [schema-import]",
        "src/cores/beta/schema.ts -> src/cores/alpha/schema.ts [schema-import]",
        "table bet_orders [prefix]",
        "name bet_orders [duplicate]",
        "sequence bet_seq [prefix]",
        "name alp_items [duplicate]",
        "src/cores/alpha/schema.ts#1 [unsupported-table-declaration]",
        "src/cores/alpha/schema.ts#2 [unsupported-table-declaration]",
        "src/cores/beta/schema.ts#1 [unsupported-table-declaration]",
        "src/cores/beta/helpers.ts#1 [unsupported-table-declaration]",
        "src/cores/beta/helpers.ts#2 [unsupported-table-declaration]",
        "src/cores/beta/helpers.ts#3 [unsupported-table-declaration]",
        "src/cores/beta/helpers.ts#4 [unsupported-table-declaration]",
      ].toSorted(),
    );
  });

  it("attributes enums, sequences and views as well as tables", () => {
    expect(schemaObjects(fixture("tables")).objects.map((o) => `${o.kind} ${o.name}`).toSorted()).toEqual([
      "enum alp_status",
      "enum bet_kind",
      "sequence bet_seq",
      "table alp_items",
      "table bet_orders",
      "table bet_orders",
      "table plt_events",
      "view alp_items",
    ]);
  });
});