import { describe, expect, it } from "vitest";

import { checkScopedRegistration } from "./checks";
import { fixture, loadProject, repoRoot } from "./project";
import { ForbiddenError } from "@/platform/domain";

import { adminOnlyReads, checkAdminOnlyReads, registeredReads, scopedExempt, type AdminOnlyRead } from "./scoped-reads";

describe("guardian 5: every channel that takes a Scope is registered", () => {
  it("holds for the repository", () => {
    // Not ratchetable: an unchecked read of client data is never accepted debt.
    expect(checkScopedRegistration(loadProject(repoRoot), registeredReads, scopedExempt)).toEqual([]);
  });

  it("reports channels that take a Scope without being registered or exempt, and entries left behind", () => {
    const registered = ["alpha.registered", "alpha.gone"];
    const exempt = { "alpha.exempt": "fixture: a write", "alpha.alsoGone": "fixture: an exemption left behind" };
    expect(checkScopedRegistration(fixture("scoped-reads"), registered, exempt).map((v) => v.key).toSorted()).toEqual([
      "alpha.adminOnly [unregistered]",
      "alpha.alsoGone [stale-exemption]",
      "alpha.arrow [unregistered]",
      "alpha.gone [stale-registration]",
      "alpha.optional [unregistered]",
      "alpha.unregistered [unregistered]",
      "alpha.viaAlias [unregistered]",
    ]);
  });
});

describe("guardian 5: admin-only reads", () => {
  it("forbids a client scope in every registered read", async () => {
    expect(await checkAdminOnlyReads(adminOnlyReads)).toEqual([]);
  });

  it("reports a read that answers a client scope with data or with another error", async () => {
    const reads: AdminOnlyRead[] = [
      { name: "fixture.forbidden", call: () => Promise.reject(new ForbiddenError()) },
      { name: "fixture.open", call: () => Promise.resolve({ secret: true }) },
      { name: "fixture.crashes", call: () => Promise.reject(new TypeError("boom")) },
    ];
    expect((await checkAdminOnlyReads(reads)).map((v) => v.key)).toEqual(["fixture.open [not-forbidden]", "fixture.crashes [not-forbidden]"]);
  });
});
