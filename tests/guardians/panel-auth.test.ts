import { describe, expect, it } from "vitest";

import { checkPanelAuth } from "./checks";
import { fixture, loadProject, programTimeoutMs, repoRoot } from "./project";

describe("guardian 10: panel authorization", { timeout: programTimeoutMs }, () => {
  it("finds every panel entry point opening with its check in the repository", () => {
    // Not ratchetable: a missing authorization check is never accepted debt.
    expect(checkPanelAuth(loadProject(repoRoot))).toEqual([]);
  });

  it("reports entry points that skip the check, check late or out of place, or cannot be followed", () => {
    const exceptions = {
      "src/app/(panel)/excepted/actions.ts#openAction": "fixture: allowed without a check",
      "src/app/(panel)/gone/actions.ts#removed": "fixture: an exception left behind",
    };
    const currentScope = {
      "src/app/(panel)/together/page.tsx#default": "fixture: may open with currentScope",
      "src/app/(panel)/gone/page.tsx#default": "fixture: an allowance left behind",
    };
    expect(checkPanelAuth(fixture("panel-auth"), exceptions, currentScope).map((v) => v.key).toSorted()).toEqual([
      "src/app/(panel)/api/route.ts#GET [no-check]",
      "src/app/(panel)/compute/page.tsx#default [late-check]",
      "src/app/(panel)/early-read/page.tsx#default [late-check]",
      "src/app/(panel)/gone/actions.ts#removed [stale-exception]",
      "src/app/(panel)/gone/page.tsx#default [stale-current-scope]",
      "src/app/(panel)/homonym/page.tsx#default [no-check]",
      "src/app/(panel)/in-if/page.tsx#default [misplaced-check]",
      "src/app/(panel)/in-try/actions.ts#swallowedAction [misplaced-check]",
      "src/app/(panel)/inline/page.tsx#act [inline-server-action]",
      "src/app/(panel)/late/page.tsx#default [late-check]",
      "src/app/(panel)/meta/page.tsx#generateMetadata [no-check]",
      "src/app/(panel)/no-await/page.tsx#default [misplaced-check]",
      "src/app/(panel)/peek/page.tsx#default [current-scope]",
      "src/app/(panel)/reexport/route.ts#GET [unsupported-export]",
      "src/app/(panel)/star/page.tsx#* [unsupported-export]",
      "src/app/(panel)/things/actions.ts#arrowAction [no-check]",
      "src/app/(panel)/things/actions.ts#hidden [unsupported-export]",
      "src/app/(panel)/things/actions.ts#lateAction [late-check]",
      "src/app/(panel)/tsx-route/route.tsx#GET [no-check]",
      "src/app/(panel)/unchecked/page.tsx#default [no-check]",
      "src/app/elsewhere/actions.ts#outsideThePanel [no-check]",
    ]);
  });
});
