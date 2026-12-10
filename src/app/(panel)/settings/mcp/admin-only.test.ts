// A client user gets from the MCP access screen what a missing route answers, from the page and from both actions.
import { describe, expect, it, vi } from "vitest";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const tokens = vi.hoisted(() => ({ createMcpToken: vi.fn<Double>(), listMcpTokens: vi.fn<Double>(), revokeMcpToken: vi.fn<Double>() }));
// The real guard runs: only who is asking is replaced.
vi.mock("@/cores/access", () => ({
  ...tokens,
  MCP_TOKEN_LIMITS: { active: 10 },
  getScope: async () => ({ status: "ok", scope: { kind: "client", userId: "u1", clientId: "c1" }, account: { name: "Marta" } }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("../../_shell/PanelShell", () => ({ PanelShell: () => null }));

import { createMcpTokenAction, revokeMcpTokenAction } from "./actions";
import McpAccessPage from "./page";

describe("the MCP access screen", () => {
  it("does not exist for a client user", async () => {
    await expect(McpAccessPage()).rejects.toThrow("not found");
    const form = new FormData();
    form.append("name", "Laptop");
    await expect(createMcpTokenAction(form)).rejects.toThrow("not found");
    await expect(revokeMcpTokenAction("00000000-0000-4000-8000-000000000000")).rejects.toThrow("not found");
    for (const core of Object.values(tokens)) expect(core).not.toHaveBeenCalled();
  });
});
