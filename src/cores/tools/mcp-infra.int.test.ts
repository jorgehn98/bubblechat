import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { internalHosts, updateSettings } from "@/cores/instance";
import { closeDb, runMigrations } from "@/platform/db";

import { callTool, getMcpServer, refreshMcpServer, testMcpTool } from ".";
import { admin, auditOf, capturingLogs, context, enable, eventsOf, listed, useMcpTestHooks } from "./internal/test-kit-db";

// The instance settings are read from the database before any request. When that fails it is our failure, not the
// server's: the answer is `internal`, and the server's last error and the events stay as they were.
vi.mock("@/cores/instance", async (importActual) => {
  const actual = await importActual<Record<string, unknown> & { internalHosts: () => Promise<string[]> }>();
  return { ...actual, internalHosts: vi.fn<() => Promise<string[]>>(actual.internalHosts) };
});

const url = inject("testDatabaseUrl");

beforeAll(async () => {
  await runMigrations(url);
  await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
});

afterAll(async () => {
  await updateSettings(admin, { internalHosts: null });
  await closeDb();
});

useMcpTestHooks();

const breaks = () => vi.mocked(internalHosts).mockRejectedValueOnce(new Error("the database is down: postgres://user:secret@db/app"));

describe("tools: a failure of our own infrastructure is never the server's", () => {
  it("answers internal to a call, to a refresh and to a test, and records nothing about the server", async () => {
    const made = await listed({ mode: "modern" });
    await enable(made.id, "echo");
    const before = await eventsOf(made.seeded.clientId);

    breaks();
    const call = await capturingLogs(() => callTool({ botId: made.seeded.botId, key: `mcp:${made.id}:echo`, input: { text: "x" }, context: context() }));
    expect(call.value).toEqual({ ok: false, code: "internal" });
    expect(call.logged).toContain(`server=${made.id}`);
    expect(call.logged).not.toMatch(/secret|postgres/);

    breaks();
    const refresh = await capturingLogs(() => refreshMcpServer(admin, made.id));
    expect(refresh.value).toEqual({ ok: false, code: "internal" });
    expect(refresh.logged).not.toMatch(/secret|postgres/);

    breaks();
    const test = await capturingLogs(() => testMcpTool(admin, made.id, "echo", { text: "x" }));
    expect(test.value).toEqual({ ok: false, code: "internal", durationMs: 0 });

    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: null, lastErrorAt: null });
    expect(await eventsOf(made.seeded.clientId)).toEqual(before);
    // Nothing was sent, so nothing is audited as a test.
    expect((await auditOf(made.id)).filter(([action]) => action === "tools.test_mcp_tool")).toEqual([]);
  });
});
