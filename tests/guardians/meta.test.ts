import { describe, expect, it } from "vitest";

import { checkImports, checkMeta } from "./checks";
import { fixture, loadProject, repoRoot, unratcheted } from "./project";

describe("metatest: owner map, ratchet and tree agree", () => {
  it("holds for the repository", () => {
    expect(checkMeta(loadProject(repoRoot))).toEqual([]);
  });

  it("reports dead owners and channels, stale ratchet entries, and files or tables without exactly one owner", () => {
    expect(checkMeta(fixture("meta")).map((v) => v.key).toSorted()).toEqual(
      [
        "owner beta [no-live-files]",
        "owner beta [missing-surface]",
        "alpha.ghost [missing-channel]",
        "src/orphan.ts [owners:0]",
        "src/platform/ui/widget.ts [owners:2]",
        "drizzle/0001_ghost_init.sql [owners:0]",
        "table zzz_nobody [owners:0]",
        "table alp_items [owners:2]",
        "ratchet imports:src/x.ts -> src/y.ts [sibling] [stale]",
      ].toSorted(),
    );
  });

  it("subtracts live ratchet entries from a guardian's result", () => {
    const meta = fixture("meta");
    const ratcheted = "src/cores/alpha/index.ts -> src/app/page.ts [composition]";
    expect(checkImports(meta).map((v) => v.key)).toContain(ratcheted);
    expect(unratcheted(meta, checkImports(meta)).map((v) => v.key)).not.toContain(ratcheted);
  });
});