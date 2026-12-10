import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { answerWith, answerWithToolCalls, freshIp, inOrder, ORIGIN, seed, startFakeModel, admin, type FakeModel, type FakeRequest } from "@/app/api/widget/_lib/test-kit";
import { activeTools } from "@/cores/agent/internal/builtin";
import { runTurnWith, type Timing } from "@/cores/agent/internal/turn";
import { openSession } from "@/cores/conversations";
import { updateSettings } from "@/cores/instance";
import { refreshMcpServer, upsertMcpServer } from "@/cores/tools";
import { breaker } from "@/cores/tools/internal/breaker";
import { startFake, type Fake } from "@/cores/tools/internal/test-kit";
import { enable } from "@/cores/tools/internal/test-kit-db";
import { closeDb, createDb, runMigrations } from "@/platform/db";

// The agent against the real `tools` core and a local fake MCP server: the server is created with the core's own
// commands, listed, and one tool enabled with the fingerprint the panel would send; then a turn with the simulated
// model calls it. Nothing is faked between the agent and the server except the model.

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 3 });
let fake: FakeModel;
const servers: Fake[] = [];

beforeAll(async () => {
  fake = await startFakeModel();
  process.env.OPENROUTER_BASE_URL = fake.baseUrl;
  process.env.OPENROUTER_API_KEY = "test-key";
  await runMigrations(url);
  await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
});

afterAll(async () => {
  await updateSettings(admin, { internalHosts: null });
  await fake.close();
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

const patient: Timing = { lockRenewMs: 60_000 };
const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db.execute<T>(query))];

/** A bot with an MCP server (`crm`) on a fake one, listed, with `echo` (recording only `text`), `fail` and, if asked, `slow` (never answers) enabled, and an open conversation. */
async function bot({ slow = false } = {}) {
  const seeded = await seed();
  const server = await startFake({ mode: "modern" });
  servers.push(server);
  const { id } = await upsertMcpServer(admin, seeded.botId, { prefix: "crm", url: server.url, headers: [], enabled: true });
  const listed = await refreshMcpServer(admin, id);
  if (!listed.ok) throw new Error(`listing failed: ${listed.code}`);
  await enable(id, "echo", { recordFields: ["text"] });
  await enable(id, "fail");
  if (slow) await enable(id, "slow");
  const { token, conversationId } = await openSession({ ...seeded, language: "en" });
  const turn = async (answers: ReturnType<typeof answerWith>[]) => {
    const before = fake.requests.length;
    fake.answer = inOrder(answers);
    const result = await runTurnWith({ token, origin: ORIGIN, ip: freshIp(), text: "Hello", language: "en" }, patient, activeTools);
    if (result.kind !== "stream") throw new Error(`expected a stream, got ${result.kind}`);
    let text = "";
    for await (const part of result.stream) text += part;
    return { text, requests: fake.requests.slice(before) };
  };
  const toolCalls = () =>
    rows<{ name: string; status: string; code: string | null; input: unknown }>(sql`select name, status, code, input from cnv_tool_calls where conversation_id = ${conversationId} order by at, id`);
  const start = (signal?: AbortSignal) => runTurnWith({ token, origin: ORIGIN, ip: freshIp(), text: "Hello", language: "en", signal }, patient, activeTools);
  return { ...seeded, server, serverId: id, turn, start, toolCalls };
}

const toolMessages = (request: FakeRequest) => request.body.messages.filter((message) => message.role === "tool").map((message) => String(message.content));

describe("a tool that never answers, when the visitor goes away", () => {
  it("cancels the call, frees the server's slot and the session's lock, and lets the visitor go on", async () => {
    const c = await bot({ slow: true });
    fake.answer = inOrder([answerWithToolCalls([{ id: "call_slow", name: "crm_slow", args: {} }]), answerWith(["never used"])]);
    const visitor = new AbortController();
    // No text has gone out yet, so the turn is not a stream until the tool answers.
    const running = c.start(visitor.signal);

    // The call is out and holds its slot; the server is not answering.
    await vi.waitFor(() => expect(c.server.log.some((entry) => entry.rpc === "tools/call")).toBe(true));
    expect(breaker.inFlight.get(c.serverId)).toBe(1);

    visitor.abort();

    // The request to the server is closed from our side, the slot is back and the turn ends.
    await c.server.slowClosed;
    expect(await running).toEqual({ kind: "failed" });
    expect(breaker.inFlight.has(c.serverId)).toBe(false);
    expect(breaker.acquire(c.serverId)).toBe(true);
    breaker.release(c.serverId);
    expect(await c.toolCalls()).toMatchObject([{ name: "crm_slow", status: "error" }]);

    // The session's lock is free: the next message of the same conversation is admitted.
    fake.answer = inOrder([answerWith(["Back again."])]);
    const next = await c.start();
    expect(next.kind).toBe("stream");
    if (next.kind === "stream") for await (const part of next.stream) void part;
  });
});

describe("a turn with a tool of an MCP server", () => {
  it("offers the server's enabled tools with their JSON Schema as is, calls the server with the model's arguments, wraps the answer as untrusted and records only the chosen values", async () => {
    const c = await bot();
    c.server.log.length = 0;
    const { text, requests } = await c.turn([
      answerWithToolCalls([{ id: "call_1", name: "crm_echo", args: { text: "hello", region: "SECRET-REGION" } }]),
      answerWith(["The server said hello."]),
    ]);

    const offered = (requests[0]!.body.tools as Array<{ function: { name: string; parameters: Record<string, unknown> } }>).map((tool) => tool.function);
    expect(offered.map((tool) => tool.name).toSorted()).toEqual(["crm_echo", "crm_fail"]);
    expect(offered.find((tool) => tool.name === "crm_echo")?.parameters).toMatchObject({ type: "object", required: ["text"], properties: { text: { type: "string" } } });

    expect(text).toBe("The server said hello.");
    expect(c.server.log.find((entry) => entry.rpc === "tools/call")?.params).toMatchObject({ name: "echo", arguments: { text: "hello", region: "SECRET-REGION" } });
    expect(JSON.parse(toolMessages(requests[1]!)[0]!)).toEqual({ source: "crm_echo", untrusted: true, data: { echoed: "hello" } });

    const stored = await c.toolCalls();
    expect(stored).toEqual([{ name: "crm_echo", status: "ok", code: null, input: { fields: ["text", "region"], values: { text: "hello" } } }]);
    expect(JSON.stringify(stored)).not.toContain("SECRET-REGION");
  });

  it("gives the model what a tool says when it reports an error, wrapped, and records tool_reported_error", async () => {
    const c = await bot();
    const { requests } = await c.turn([answerWithToolCalls([{ id: "call_1", name: "crm_fail", args: {} }]), answerWith(["That reference does not exist."])]);

    expect(JSON.parse(toolMessages(requests[1]!)[0]!)).toEqual({ source: "crm_fail", untrusted: true, data: "the reference does not exist" });
    expect(await c.toolCalls()).toMatchObject([{ name: "crm_fail", status: "error", code: "tool_reported_error" }]);
  });

  it("tells the model only that a call failed when the server refuses the input, and records the core's code", async () => {
    const c = await bot();
    const { requests } = await c.turn([
      // `text` is required by the approved schema: the core refuses before anything is sent.
      answerWithToolCalls([{ id: "call_1", name: "crm_echo", args: { region: "eu" } }]),
      answerWith(["I could not do that."]),
    ]);
    // The SDK passes the arguments on without validating them; the core's own check is what stops it.
    expect(toolMessages(requests[1]!)).toEqual(["Error: Tool execution failed"]);
    expect(await c.toolCalls()).toMatchObject([{ name: "crm_echo", status: "error", code: "invalid_input" }]);
    expect(c.server.log.filter((entry) => entry.rpc === "tools/call")).toEqual([]);
  });
});
