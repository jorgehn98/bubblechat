import path from "node:path";

import { describe, expect, it } from "vitest";

import { checkImports, checkMeta } from "./checks";
import { fixture, loadOwners, loadProject, programTimeoutMs, repoRoot, unratcheted } from "./project";

const load = (name: string) => () => loadOwners(path.join(import.meta.dirname, "fixtures", name));

describe("metatest: owner map, ratchet and tree agree", { timeout: programTimeoutMs }, () => {
  it("holds for the repository", () => {
    expect(checkMeta(loadProject(repoRoot))).toEqual([]);
  });

  it("reports dead paths and channels, ungoverned script extensions, stale ratchet entries, and files or schema objects without exactly one owner", () => {
    expect(checkMeta(fixture("meta")).map((v) => v.key).toSorted()).toEqual(
      [
        "owner alpha: src/cores/alpha-legacy/** [no-live-files]",
        "owner beta: src/cores/beta/** [no-live-files]",
        "owner beta [missing-surface]",
        "alpha.ghost [missing-channel]",
        "src/app/legacy.js [script-extension]",
        "widget/src/entry.mts [script-extension]",
        "src/orphan.ts [owners:0]",
        "src/platform/ui/widget.ts [owners:2]",
        "drizzle/0001_ghost_init.sql [owners:0]",
        "table zzz_nobody [owners:0]",
        "enum zzz_mood [owners:0]",
        "ratchet imports:src/x.ts -> src/y.ts [sibling] [stale]",
      ].toSorted(),
    );
  });

  it("rejects an owner map where two owners share a table prefix", () => {
    expect(() => loadOwners(path.join(import.meta.dirname, "fixtures/duplicate-prefix"))).toThrow(
      "owners.json: platform and reports share tablePrefix plt_",
    );
  });

  it("rejects a channel that is declared twice", () => {
    expect(() => loadOwners(path.join(import.meta.dirname, "fixtures/duplicate-channel"))).toThrow(
      "owners.json: models lists channel embed twice",
    );
  });

  it("rejects a consumer that is not an owner or is the channel's own core", () => {
    expect(() => loadOwners(path.join(import.meta.dirname, "fixtures/unknown-consumer"))).toThrow(
      "owners.json: models.embed names consumer ghost, which is not an owner",
    );
    expect(() => loadOwners(path.join(import.meta.dirname, "fixtures/self-consumer"))).toThrow(
      "owners.json: models.embed names its own core as a consumer",
    );
  });

  it("rejects a consumer that can never import the core: platform, presentation, or a core at the same or a lower level", () => {
    expect(load("platform-consumer")).toThrow("owners.json: models.embed names consumer platform, a platform owner, which can never import a core");
    expect(load("presentation-consumer")).toThrow("owners.json: models.embed names consumer ui, a presentation owner, which can never import a core");
    expect(load("sibling-consumer")).toThrow(
      "owners.json: models.embed names consumer peer, a core at level 1, which is not above level 1 and can never import it",
    );
    expect(load("lower-consumer")).toThrow(
      "owners.json: models.embed names consumer low, a core at level 0, which is not above level 1 and can never import it",
    );
  });

  it("accepts as consumers a higher core, a crosscut and composition", () => {
    expect(loadOwners(path.join(import.meta.dirname, "fixtures/allowed-consumers")).map((owner) => owner.name)).toEqual(["models", "high", "reports", "app"]);
  });

  it("subtracts live ratchet entries from a guardian's result", () => {
    const meta = fixture("meta");
    const ratcheted = "src/cores/alpha/index.ts -> src/app/page.ts [composition]";
    expect(checkImports(meta).map((v) => v.key)).toContain(ratcheted);
    expect(unratcheted(meta, checkImports(meta)).map((v) => v.key)).not.toContain(ratcheted);
  });
});