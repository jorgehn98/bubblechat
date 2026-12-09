import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ForbiddenError } from "@/platform/domain";

import { checkScopedRegistration } from "./checks";
import { fixture, loadProject, programTimeoutMs, repoRoot } from "./project";
import {
  adminOnlyReads,
  checkAdminOnlyReads,
  checkAdminOnlyReadsAsAdmin,
  citedTests,
  registeredReads,
  scopedExempt,
  type AdminOnlyRead,
} from "./scoped-reads";

describe("guardian 5: every channel that takes a Scope is registered", () => {
  it(
    "holds for the repository",
    () => {
      // Not ratchetable: an unchecked read of client data is never accepted debt.
      expect(checkScopedRegistration(loadProject(repoRoot), registeredReads, scopedExempt)).toEqual([]);
    },
    programTimeoutMs,
  );

  it(
    "reports channels that take a Scope without being registered or exempt, exemptions that return data, and entries left behind",
    () => {
      const registered = ["alpha.registered", "alpha.registeredData", "alpha.gone"];
      const exempt = Object.fromEntries(
        ["exempt", "exemptIds", "exemptMaybe", "exemptObject", "exemptString", "exemptList", "exemptIdCount", "alsoGone"].map((name) => [
          `alpha.${name}`,
          "fixture",
        ]),
      );
      expect(checkScopedRegistration(fixture("scoped-reads"), registered, exempt).map((v) => v.key).toSorted()).toEqual([
        "alpha.adminOnly [unregistered]",
        "alpha.alsoGone [stale-exemption]",
        "alpha.arrow [unregistered]",
        "alpha.exemptIdCount [exempt-returns-data]",
        "alpha.exemptList [exempt-returns-data]",
        "alpha.exemptObject [exempt-returns-data]",
        "alpha.exemptString [exempt-returns-data]",
        "alpha.gone [stale-registration]",
        "alpha.optional [unregistered]",
        "alpha.unregistered [unregistered]",
        "alpha.viaAlias [unregistered]",
        "alpha.wrapped [unregistered]",
        "alpha.wrappedOptional [unregistered]",
      ]);
    },
    programTimeoutMs,
  );

  it(
    "fails loudly when the project declares no Scope instead of finding nothing",
    () => {
      expect(() => checkScopedRegistration(fixture("scoped-reads-no-scope"), [], {})).toThrow("does not declare the type Scope");
    },
    programTimeoutMs,
  );

  it("cites tests that exist in the exemptions that rely on them", () => {
    for (const { file, test } of citedTests) {
      expect(readFileSync(path.join(repoRoot, file), "utf8"), `${file} › ${test}`).toContain(`it("${test}"`);
    }
    expect(Object.values(scopedExempt).filter((reason) => reason.includes("proved by"))).toHaveLength(11);
  });
});

describe("guardian 5: admin-only calls", () => {
  it("forbids a client scope in every registered call", async () => {
    expect(await checkAdminOnlyReads(adminOnlyReads)).toEqual([]);
  });

  it("reports a call that answers a client scope with data or with another error", async () => {
    const reads: AdminOnlyRead[] = [
      { name: "fixture.forbidden", call: () => Promise.reject(new ForbiddenError()) },
      { name: "fixture.open", call: () => Promise.resolve({ secret: true }) },
      { name: "fixture.crashes", call: () => Promise.reject(new TypeError("boom")) },
    ];
    expect((await checkAdminOnlyReads(reads)).map((v) => v.key)).toEqual(["fixture.open [not-forbidden]", "fixture.crashes [not-forbidden]"]);
  });

  it("reports a call that forbids the admin too, such as one that always throws", async () => {
    const reads: AdminOnlyRead[] = [
      { name: "fixture.works", call: () => Promise.resolve([]) },
      { name: "fixture.not-found", call: () => Promise.reject(new TypeError("placeholder id")) },
      { name: "fixture.always-forbidden", call: () => Promise.reject(new ForbiddenError()) },
    ];
    expect((await checkAdminOnlyReadsAsAdmin(reads)).map((v) => v.key)).toEqual(["fixture.always-forbidden [admin-forbidden]"]);
  });
});
