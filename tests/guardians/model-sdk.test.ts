import { describe, expect, it } from "vitest";

import { checkModelSdk } from "./checks";
import { fixture, loadProject, programTimeoutMs, repoRoot, unratcheted } from "./project";

describe("guardian 6: model SDK", { timeout: programTimeoutMs }, () => {
  it("finds no unratcheted violation in the repository", () => {
    const repo = loadProject(repoRoot);
    expect(unratcheted(repo, checkModelSdk(repo))).toEqual([]);
  });

  it("reports model SDK imports and literals naming openrouter.ai outside the models core, @ai-sdk/mcp outside the tools core, and the MCP server SDK outside src/app/api/mcp", () => {
    expect(checkModelSdk(fixture("model-sdk")).map((v) => v.key).toSorted()).toEqual(
      [
        "src/cores/bots/mcp-server.ts -> @modelcontextprotocol/server [model-sdk]",
        "src/app/api/widget/route.ts -> @modelcontextprotocol/server [model-sdk]",
        "src/app/api/widget/route.ts -> @modelcontextprotocol/core [model-sdk]",
        "src/app/api/mcp-admin/route.ts -> @modelcontextprotocol/server [model-sdk]",
        "src/app/chat.ts -> @openrouter/ai-sdk-provider [model-sdk]",
        "src/cores/bots/index.ts -> @ai-sdk/openai [model-sdk]",
        "src/cores/bots/mcp.ts -> @ai-sdk/mcp [model-sdk]",
        "src/cores/bots/mcp.ts -> @ai-sdk/mcp/mcp-stdio [model-sdk]",
        "src/cores/tools/internal/stdio.ts -> @ai-sdk/mcp/mcp-stdio [model-sdk]",
        "src/cores/tools/internal/model.ts -> @ai-sdk/openai [model-sdk]",
        "src/cores/tools/internal/model.ts -> ai [model-sdk]",
        "src/cores/bots/index.ts -> ai [model-sdk]",
        "src/app/direct.ts -> @anthropic-ai/sdk [model-sdk]",
        "src/app/direct.ts -> @google/genai [model-sdk]",
        "src/app/direct.ts -> @google/generative-ai [model-sdk]",
        "src/app/direct.ts -> @mistralai/mistralai [model-sdk]",
        "src/app/direct.ts -> openai [model-sdk]",
        "src/app/direct.ts#1 [openrouter-url]",
        "src/app/direct.ts#2 [openrouter-url]",
        "src/app/direct.ts#3 [openrouter-url]",
      ].toSorted(),
    );
  });
});