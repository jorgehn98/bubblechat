// How each kind of Railway token is sent, and whose usage is asked for: the request as it leaves, without a server.
import { afterEach, describe, expect, it, vi } from "vitest";

import { railwayApi } from "./railway";

vi.mock("@/platform/config/env", () => ({ getEnv: () => ({}) }));

const TOKEN = "railway-token-sample-value"; // gitleaks:allow (sample)

/** Answers every request with an empty day of usage and keeps what was sent. */
function stubFetch() {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ data: { usage: [] } }));
  vi.stubGlobal("fetch", fetch);
  return () => {
    const [url, init] = fetch.mock.calls[0] ?? [];
    return { url, init, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> } };
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("railwayApi", () => {
  it("sends a project token in Project-Access-Token, never as a bearer, and asks for its project's usage", async () => {
    const sent = stubFetch();
    await railwayApi({ projectToken: TOKEN }).usage("2026-12-10", { projectId: "proj-a" });

    const { url, init, headers, body } = sent();
    expect(url).toBe("https://backboard.railway.com/graphql/v2");
    expect(headers.get("project-access-token")).toBe(TOKEN);
    expect(headers.has("authorization")).toBe(false);
    expect(init?.redirect).toBe("error");
    expect(body.query).toMatch(/^query ProjectUsage\(\$projectId: String!/);
    expect(body.query).toContain("usage(projectId: $projectId,");
    expect(body.variables).toEqual({
      projectId: "proj-a",
      startDate: "2026-12-10T00:00:00.000Z",
      endDate: "2026-12-11T00:00:00.000Z",
      measurements: ["CPU_USAGE", "MEMORY_USAGE_GB", "NETWORK_TX_GB", "DISK_USAGE_GB", "BACKUP_USAGE_GB"],
    });
  });

  it("sends a workspace token as a bearer and asks for the workspace's usage, as before", async () => {
    const sent = stubFetch();
    await railwayApi({ workspaceToken: TOKEN }).usage("2026-12-10", { workspaceId: "ws-main" });

    const { headers, body } = sent();
    expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(headers.has("project-access-token")).toBe(false);
    expect(body.query).toMatch(/^query Usage\(\$workspaceId: String,/);
    expect(body.variables).toMatchObject({ workspaceId: "ws-main" });
    expect(body.variables).not.toHaveProperty("projectId");
  });
});
