import { describe, expect, it } from "vitest";

import { checkSurfaces } from "./checks";
import { fixture, loadProject, programTimeoutMs, repoRoot, unratcheted } from "./project";

describe("guardian 4: surfaces", { timeout: programTimeoutMs }, () => {
  it("finds no unratcheted violation in the repository", () => {
    const repo = loadProject(repoRoot);
    expect(unratcheted(repo, checkSurfaces(repo))).toEqual([]);
  });

  it("reports routes and jobs that reach a core past its index.ts", () => {
    expect(checkSurfaces(fixture("surfaces")).map((v) => v.key).toSorted()).toEqual([
      "src/app/route.ts -> src/cores/low/service.ts [surface]",
      "src/cores/high/jobs/sync.ts -> src/cores/low/service.ts [surface]",
    ]);
  });
});