import { describe, expect, it } from "vitest";

import { checkChannels, coreExports } from "./checks";
import { fixture, loadProject, repoRoot, unratcheted } from "./project";

describe("guardian 8: channels", () => {
  it("finds no unratcheted violation in the repository", () => {
    const repo = loadProject(repoRoot);
    expect(unratcheted(repo, checkChannels(repo))).toEqual([]);
  });

  it("reports value exports of index.ts missing from owners.json, re-exports and export * included", () => {
    expect(checkChannels(fixture("channels")).map((v) => v.key).toSorted()).toEqual([
      "alpha.Mode [undeclared-channel]",
      "alpha.fromStar [undeclared-channel]",
      "alpha.undeclared [undeclared-channel]",
    ]);
  });

  it("classifies type-only exports as types, even when they name a class", () => {
    const exports = coreExports(fixture("channels")).get("alpha");
    expect(exports?.types.toSorted()).toEqual(["Other", "Port", "Service", "Shape", "StarType"]);
    expect(exports?.values.toSorted()).toEqual(["Mode", "declared", "default", "fromStar", "renamed", "undeclared"]);
  });
});