import { describe, expect, it } from "vitest";

import { checkImports } from "./checks";
import { fixture, loadProject, programTimeoutMs, repoRoot, unratcheted } from "./project";

const keys = (violations: { key: string }[]) => violations.map((violation) => violation.key).toSorted();

describe("guardian 1: imports", { timeout: programTimeoutMs }, () => {
  it("finds no unratcheted violation in the repository", () => {
    const repo = loadProject(repoRoot);
    expect(unratcheted(repo, checkImports(repo))).toEqual([]);
  });

  it("reports every broken rule, cycle and unresolvable import of the fixture, and nothing else", () => {
    expect(keys(checkImports(fixture("imports")))).toEqual(
      [
        "src/platform/leak.ts -> src/cores/low/index.ts [platform-boundary]",
        "src/cores/peer/index.ts -> src/cores/low/index.ts [sibling]",
        "src/cores/low/up.ts -> src/cores/high/index.ts [upward]",
        "src/cores/low/app.ts -> src/app/page.ts [composition]",
        "src/cores/high/index.ts -> src/cores/low/service.ts [not-public-surface]",
        "src/cores/high/index.ts -> src/cores/low/internal/helper.ts [internal]",
        "src/crosscut/reports/index.ts -> src/cores/low/service.ts [not-public-surface]",
        "src/crosscut/reports/index.ts -> src/ui/button.ts [crosscut-boundary]",
        "src/ui/button.ts -> src/platform/db.ts [presentation-boundary]",
        "src/app/lazy.ts#1 [dynamic-specifier]",
        "src/ui/legacy.ts#1 [dynamic-specifier]",
        "src/ui/legacy.ts -> src/platform/db.ts [presentation-boundary]",
        "src/app/broken.ts -> @/missing [unresolved]",
        "src/app/broken.ts -> ./nope [unresolved]",
        "src/app/outside.ts -> outside.ts [unowned-target]",
        "cycle [src/cores/high/a.ts, src/cores/high/b.ts]",
      ].toSorted(),
    );
  });

  it("points at the importing line", () => {
    const violation = checkImports(fixture("imports")).find((v) => v.key.endsWith("[sibling]"));
    expect(violation?.message).toBe("src/cores/peer/index.ts:2 (peer) imports src/cores/low/index.ts (low): sibling");
  });
});