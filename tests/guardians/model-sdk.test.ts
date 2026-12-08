import { describe, expect, it } from "vitest";

import { checkModelSdk } from "./checks";
import { fixture, loadProject, repoRoot, unratcheted } from "./project";

describe("guardian 6: model SDK", () => {
  it("finds no unratcheted violation in the repository", () => {
    const repo = loadProject(repoRoot);
    expect(unratcheted(repo, checkModelSdk(repo))).toEqual([]);
  });

  it("reports any import of ai, @ai-sdk/* or @openrouter/* outside the models core", () => {
    expect(checkModelSdk(fixture("model-sdk")).map((v) => v.key).toSorted()).toEqual([
      "src/app/chat.ts -> @openrouter/ai-sdk-provider [model-sdk]",
      "src/cores/bots/index.ts -> @ai-sdk/openai [model-sdk]",
      "src/cores/bots/index.ts -> ai [model-sdk]",
    ]);
  });
});