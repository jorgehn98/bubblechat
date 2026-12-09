import { describe, expect, it } from "vitest";

import { checkChannels, coreExports } from "./checks";
import { fixture, loadProject, programTimeoutMs, repoRoot, unratcheted } from "./project";

describe("guardian 8: channels", () => {
  it("finds no unratcheted violation in the repository", () => {
    const repo = loadProject(repoRoot);
    expect(unratcheted(repo, checkChannels(repo))).toEqual([]);
  }, programTimeoutMs);

  it("reports undeclared value exports (re-exports and export * included) and schema objects exported by index.ts", () => {
    expect(checkChannels(fixture("channels")).map((v) => v.key).toSorted()).toEqual([
      "alpha.Mode [undeclared-channel]",
      "alpha.fromStar [undeclared-channel]",
      "alpha.items [schema-export]",
      "alpha.tables [schema-export]",
      "alpha.undeclared [undeclared-channel]",
    ]);
  }, programTimeoutMs);

  it("classifies type-only exports as types, even when they name a class", () => {
    const exports = coreExports(fixture("channels")).get("alpha");
    expect(exports?.types.toSorted()).toEqual(["Item", "Other", "Port", "Service", "Shape", "StarType"]);
    expect(exports?.values.toSorted()).toEqual(["Mode", "declared", "default", "fromStar", "items", "renamed", "tables", "undeclared"]);
  }, programTimeoutMs);
});