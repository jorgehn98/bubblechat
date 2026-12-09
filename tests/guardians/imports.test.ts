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
        "src/cores/mid/index.ts -> vault.payout [consumer]",
        "src/crosscut/reports/vault.ts -> vault.ledger [consumer]",
        "src/app/vault.ts -> vault.payout [consumer]",
        "src/app/vault-renamed.ts -> vault.ledger [consumer]",
        "src/app/vault-reexport.ts -> vault.payout [consumer]",
        "src/app/vault-dynamic.ts -> vault.ledger [consumer]",
        "src/app/vault-opaque.ts -> src/cores/vault/index.ts [opaque-consumer]",
        // The forms of a restricted import, by a non-consumer.
        "src/app/vault-require-destructured.ts -> vault.payout [consumer]",
        "src/app/vault-require.ts -> src/cores/vault/index.ts [opaque-consumer]",
        "src/app/vault-import-equals.ts -> src/cores/vault/index.ts [opaque-consumer]",
        "src/app/vault-rest.ts -> src/cores/vault/index.ts [opaque-consumer]",
        "src/app/vault-computed.ts -> src/cores/vault/index.ts [opaque-consumer]",
        "src/app/vault-export-namespace.ts -> src/cores/vault/index.ts [opaque-consumer]",
        "src/app/vault-then.ts -> src/cores/vault/index.ts [opaque-consumer]",
        "src/app/vault-promise-all.ts -> src/cores/vault/index.ts [opaque-consumer]",
        // A consumer passing a restricted channel on.
        "src/cores/high/vault-reexport.ts -> vault.payout [re-export]",
        "src/cores/high/vault-reexport-alias.ts -> vault.ledger [re-export]",
        "src/cores/high/vault-reexport-star.ts -> src/cores/vault/index.ts [opaque-re-export]",
        "src/cores/high/vault-reexport-namespace.ts -> src/cores/vault/index.ts [opaque-re-export]",
        "src/cores/high/vault-reexport-local.ts -> vault.payout [re-export]",
        "src/cores/high/vault-reexport-local-namespace.ts -> src/cores/vault/index.ts [opaque-re-export]",
        "src/cores/high/vault-reexport-default.ts -> vault.payout [re-export]",
        "src/cores/high/vault-reexport-default-namespace.ts -> src/cores/vault/index.ts [opaque-re-export]",
      ].toSorted(),
    );
  });

  it("lets a channel's consumers and its own core import it, and ignores type-only imports", () => {
    const importers = checkImports(fixture("imports")).map((v) => v.key.split(" -> ")[0]);
    for (const file of [
      "src/cores/high/vault.ts",
      "src/cores/vault/self.ts",
      "src/app/vault-types.ts",
      "src/app/vault-import-equals-type.ts",
      "src/app/vault-export-types.ts",
      "src/app/vault-import-type.ts",
      "src/cores/high/vault-reexport-types.ts",
      "src/cores/high/vault-wrapped.ts",
    ]) {
      expect(importers).not.toContain(file);
    }
  });

  it("names the channel, the importer and the consumers in the message", () => {
    const violation = checkImports(fixture("imports")).find((v) => v.key === "src/app/vault.ts -> vault.payout [consumer]");
    expect(violation?.message).toBe("src/app/vault.ts:2 (app) imports vault.payout, which only high may import");
  });

  it("points at the importing line", () => {
    const violation = checkImports(fixture("imports")).find((v) => v.key.endsWith("[sibling]"));
    expect(violation?.message).toBe("src/cores/peer/index.ts:2 (peer) imports src/cores/low/index.ts (low): sibling");
  });
});