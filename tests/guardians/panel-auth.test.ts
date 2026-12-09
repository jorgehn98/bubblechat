import { describe, expect, it } from "vitest";

import { checkPanelAuth } from "./checks";
import { fixture, loadProject, repoRoot } from "./project";

describe("guardian 10: panel authorization", () => {
  it("finds every panel entry point checking the scope first in the repository", () => {
    // Not ratchetable: a missing authorization check is never accepted debt.
    expect(checkPanelAuth(loadProject(repoRoot))).toEqual([]);
  });

  it("reports entry points that skip the check, check late, or cannot be followed", () => {
    const exceptions = {
      "src/app/(panel)/excepted/actions.ts#openAction": "fixture: allowed without a check",
      "src/app/(panel)/gone/actions.ts#removed": "fixture: an exception left behind",
    };
    expect(checkPanelAuth(fixture("panel-auth"), exceptions).map((v) => v.key).toSorted()).toEqual([
      "src/app/(panel)/api/route.ts#GET [no-check]",
      "src/app/(panel)/early-read/page.tsx#default [late-check]",
      "src/app/(panel)/gone/actions.ts#removed [stale-exception]",
      "src/app/(panel)/inline/page.tsx#act [inline-server-action]",
      "src/app/(panel)/late/page.tsx#default [late-check]",
      "src/app/(panel)/things/actions.ts#arrowAction [no-check]",
      "src/app/(panel)/things/actions.ts#hidden [unsupported-export]",
      "src/app/(panel)/things/actions.ts#lateAction [late-check]",
      "src/app/(panel)/unchecked/page.tsx#default [no-check]",
      "src/app/elsewhere/actions.ts#outsideThePanel [no-check]",
    ]);
  });
});
