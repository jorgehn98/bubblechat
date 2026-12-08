import { describe, expect, it } from "vitest";

import { checkTables } from "./checks";
import { fixture, loadProject, repoRoot, unratcheted } from "./project";

describe("guardian 2: tables", () => {
  it("finds no unratcheted violation in the repository", () => {
    const repo = loadProject(repoRoot);
    expect(unratcheted(repo, checkTables(repo))).toEqual([]);
  });

  it("reports foreign prefixes, tables with two owners, dynamic names and schema imports", () => {
    expect(checkTables(fixture("tables")).map((v) => v.key).toSorted()).toEqual([
      "src/cores/alpha/index.ts -> src/platform/schema.ts [schema-import]",
      "src/cores/beta/schema.ts -> src/cores/alpha/schema.ts [schema-import]",
      "src/cores/beta/schema.ts [dynamic-table-name]",
      "table bet_orders [duplicate]",
      "table bet_orders [prefix]",
    ]);
  });
});