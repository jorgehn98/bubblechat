import { describe, expect, it } from "vitest";

import { TOOL_LIMITS, type McpServerSummary, type ToolSummary } from "@/cores/tools";
import { dictionary } from "@/platform/i18n";

import { canAddServer, mcpRows } from "./_list";

const summary = (over: Partial<McpServerSummary>): McpServerSummary => ({
  kind: "mcp",
  id: "s1",
  prefix: "crm",
  host: "crm.example.com",
  enabled: true,
  toolCount: 8,
  enabledCount: 3,
  changedCount: 0,
  protocolVersion: "2026-07-28",
  serverName: "fake",
  lastErrorCode: null,
  lastErrorAt: null,
  refreshedAt: new Date("2026-12-01T10:00:00Z"),
  updatedAt: new Date("2026-12-01T10:00:00Z"),
  ...over,
});
const webhook: ToolSummary = {
  kind: "http",
  id: "w1",
  name: "check_stock",
  description: "d",
  method: "POST",
  host: "hooks.example.com",
  enabled: true,
  lastErrorCode: null,
  lastErrorAt: null,
  updatedAt: new Date("2026-12-01T10:00:00Z"),
};

describe("mcpRows", () => {
  const m = dictionary("en");
  const rows = (tools: ToolSummary[]) => mcpRows(m, "en", "bot1", tools);

  it("shows host and protocol, how many tools are active, links to the server and leaves the webhooks out", () => {
    expect(rows([webhook, summary({})])).toStrictEqual([
      {
        id: "s1",
        prefix: "crm",
        summary: "crm.example.com · protocol 2026-07-28",
        state: "active",
        changedCount: 0,
        tools: "3 of 8 tools active",
        error: undefined,
        href: "/bots/bot1/mcp/s1",
      },
    ]);
  });

  it("says 'not listed yet' before the first listing", () => {
    expect(rows([summary({ protocolVersion: null, toolCount: 0, enabledCount: 0 })])[0]?.summary).toBe("crm.example.com · not listed yet");
  });

  it("says off, with changes to review, with error or active, in that order of importance, and an off server keeps its error line", () => {
    const failed = { lastErrorCode: "timeout", lastErrorAt: new Date("2026-12-02T09:30:00Z") };
    const [off, review, error, active] = rows([
      summary({ id: "a", enabled: false, changedCount: 2, ...failed }),
      summary({ id: "b", changedCount: 2, ...failed }),
      summary({ id: "c", ...failed }),
      summary({ id: "d" }),
    ]);

    expect(off).toMatchObject({ state: "off", error: expect.stringContaining("did not answer in time") });
    expect(review).toMatchObject({ state: "changed", changedCount: 2 });
    expect(error?.state).toBe("error");
    expect(error?.error).toMatch(/^Last error \(Dec 2, 2026[^)]*\): The server did not answer in time\.$/);
    expect(active?.state).toBe("active");
  });
});

describe("canAddServer", () => {
  it("is true until the bot has the most servers, and counts only servers", () => {
    const servers = Array.from({ length: TOOL_LIMITS.maxServers }, (_, i) => summary({ id: `s${i}` }));
    expect(canAddServer([webhook, ...servers.slice(0, -1)])).toBe(true);
    expect(canAddServer([webhook, ...servers])).toBe(false);
  });
});
