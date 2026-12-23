import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { updateSettings } from "@/cores/instance";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { NotFoundError } from "@/platform/domain";
import type * as outbound from "@/platform/outbound";

import { callTool, getMcpServer, listTools, testMcpTool, toolset, upsertMcpServer } from ".";
import { breaker } from "./internal/breaker";
import type { FakeOptions } from "./internal/test-kit";
import {
  admin,
  auditOf,
  capturingLogs,
  context,
  enable,
  eventsOf,
  listed,
  rowOf,
  type saveServer,
  schemaOf,
  seedBot,
  useFake,
  useMcpTestHooks,
} from "./internal/test-kit-db";
import { listEvents } from "@/platform/events";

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

let now = 5_000_000;
breaker.now = () => now;
afterEach(() => {
  breaker.states.clear();
  now = 5_000_000;
});

// --------------------------------------------------------------------------- helpers

const scenarios: { name: string; options: FakeOptions }[] = [
  { name: "modern 2026-07-28", options: { mode: "modern" } },
  { name: "legacy 2025-11-25", options: { mode: "legacy", discoverStatus: 400 } },
];

/** A listed server with `echo` and `fail` enabled, as the model would have them. */
async function ready(options: FakeOptions = { mode: "modern" }, over: Parameters<typeof saveServer>[2] = {}) {
  const made = await listed(options, over);
  await enable(made.id, "echo", { recordFields: ["text"] });
  await enable(made.id, "fail");
  return made;
}
type Ready = Awaited<ReturnType<typeof ready>>;

/** The bot's tool timeout of a call is the one the test gave the server: its `timeoutMs` is only for the admin's own actions now. */
const call = (made: Pick<Ready, "seeded" | "id" | "timeoutMs">, remoteName: string, input: unknown = { text: "hi" }, extra: { signal?: AbortSignal; mcpConcurrentCalls?: number } = {}) =>
  callTool({ botId: made.seeded.botId, key: `mcp:${made.id}:${remoteName}`, input, context: context(), ...(made.timeoutMs === undefined ? {} : { timeoutMs: made.timeoutMs }), ...extra });

const key = (id: string, name: string) => `mcp:${id}:${name}`;

// --------------------------------------------------------------------------- calls

describe.each(scenarios)("tools: calling a tool of a $name server", ({ options }) => {
  const legacy = options.mode === "legacy";

  it("answers the structuredContent, with a client of its own that is closed afterwards", async () => {
    const made = await ready(options);
    made.fake.log.length = 0;
    expect(await call(made, "echo", { text: "hi", region: "eu" })).toEqual({ ok: true, data: { echoed: "hi" } });
    // One client per call: it negotiates, calls and (legacy) ends its session with a DELETE.
    expect(made.fake.posts().filter((rpc) => rpc === "tools/call")).toHaveLength(1);
    expect(made.fake.log.filter((entry) => entry.http === "DELETE")).toHaveLength(legacy ? 1 : 0);
    expect(made.fake.log.filter((entry) => entry.http === "GET")).toEqual([]);
    // The server learned nothing about the visitor's conversation: only the arguments reach it.
    const sent = made.fake.log.find((entry) => entry.rpc === "tools/call");
    expect(sent?.params).toMatchObject({ name: "echo", arguments: { text: "hi", region: "eu" } });
    expect(await eventsOf(made.seeded.clientId)).toEqual([]);
  });

  it("answers a tool that reports an error as data marked isError, records tool_reported_error and does not count it against the server", async () => {
    const made = await ready(options);
    expect(await call(made, "fail", {})).toEqual({ ok: true, data: "the reference does not exist", isError: true });
    expect((await eventsOf(made.seeded.clientId)).map((event) => [event.level, event.code, event.subjectType, event.subjectId, event.data])).toEqual([
      ["warn", "tools.call_failed", "mcp_server", made.id, { botId: made.seeded.botId, code: "tool_reported_error" }],
    ]);
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: null });
    for (let index = 0; index < 4; index++) await call(made, "fail", {});
    expect(breaker.isOpen(made.id)).toBe(false);
    expect((await toolset(made.seeded.botId)).length).toBeGreaterThan(0);
  });
});

describe("tools: what a call answers", () => {
  it("joins the texts when there is no structuredContent and says how many items it left out", async () => {
    const made = await listed({ mode: "modern", tools: [{ name: "mixed", inputSchema: schemaOf() }] });
    await enable(made.id, "mixed");
    expect(await call(made, "mixed", {})).toEqual({ ok: true, data: "first\nsecond\n[1 non-text item omitted]" });
  });

  it("answers not_found for a key that is not an enabled, supported tool of an enabled server of this bot, without touching the network", async () => {
    const made = await ready();
    const other = await seedBot();
    await enable(made.id, "explode");
    made.fake.log.length = 0;
    const bad = [
      // Another bot's key is a tool that does not exist.
      callTool({ botId: other.botId, key: key(made.id, "echo"), input: {}, context: context() }),
      // Off, and unknown.
      call(made, "slow", {}),
      call(made, "nope", {}),
      // Malformed keys.
      callTool({ botId: made.seeded.botId, key: "mcp:", input: {}, context: context() }),
      callTool({ botId: made.seeded.botId, key: `mcp:${made.id}`, input: {}, context: context() }),
      callTool({ botId: made.seeded.botId, key: `mcp:${made.id}:`, input: {}, context: context() }),
      callTool({ botId: made.seeded.botId, key: key("not-a-uuid", "echo"), input: {}, context: context() }),
      callTool({ botId: made.seeded.botId, key: key("00000000-0000-0000-0000-000000000000", "echo"), input: {}, context: context() }),
      callTool({ botId: "nope", key: key(made.id, "echo"), input: {}, context: context() }),
    ];
    expect(await Promise.all(bad)).toEqual(bad.map(() => ({ ok: false, code: "not_found" })));

    // The admin switches the tool off after toolset listed it: the call reads it again.
    await enable(made.id, "echo", { recordFields: ["text"] });
    await getDb().execute(sql`update tol_mcp_servers set tools = (select jsonb_agg(case when t->>'remoteName' = 'echo' then jsonb_set(t, '{enabled}', 'false') else t end) from jsonb_array_elements(tools) t) where id = ${made.id}`);
    expect(await call(made, "echo")).toEqual({ ok: false, code: "not_found" });
    await enable(made.id, "echo");
    // The server's switch too, and an unsupported tool.
    await upsertMcpServer(admin, made.seeded.botId, { id: made.id, prefix: "crm", url: made.fake.url, headers: [], enabled: false });
    expect(await call(made, "echo")).toEqual({ ok: false, code: "not_found" });
    await getDb().execute(sql`update tol_mcp_servers set enabled = true, tools = (select jsonb_agg(jsonb_set(t, '{supported}', 'false')) from jsonb_array_elements(tools) t) where id = ${made.id}`);
    expect(await call(made, "echo")).toEqual({ ok: false, code: "not_found" });
    expect(made.fake.log).toEqual([]);
  });

  it("refuses an input that is not a plain object of at most 16 KiB, and a context that is not short printable text, sending nothing", async () => {
    const made = await ready();
    made.fake.log.length = 0;
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const results = await Promise.all(
      [[], "text", null, 5, new Map(), circular, { text: "x".repeat(16 * 1024) }, { n: 1n }, Object.create({ inherited: 1 })].map((input) => call(made, "echo", input)),
    );
    expect(results).toEqual(results.map(() => ({ ok: false, code: "invalid_input" })));
    const bad = await callTool({ botId: made.seeded.botId, key: `mcp:${made.id}:echo`, input: { text: "a" }, context: context({ turnId: "has space" }) });
    expect(bad).toEqual({ ok: false, code: "invalid_input" });
    expect(made.fake.log).toEqual([]);
    // Exactly 16 KiB of JSON goes through.
    const overhead = JSON.stringify({ text: "" }).length;
    const exact = { text: "x".repeat(16 * 1024 - overhead) };
    expect(Buffer.byteLength(JSON.stringify(exact))).toBe(16 * 1024);
    expect(await call(made, "echo", exact)).toMatchObject({ ok: true });
    // invalid_input is the caller's fault: no last error, no event.
    expect(await eventsOf(made.seeded.clientId)).toEqual([]);
  });

});

// Passes through to the real fetch; a test makes the second `tools/call` of a call fail before it leaves.
const secondRound = vi.hoisted(() => ({ failWith: undefined as string | undefined }));
vi.mock("@/platform/outbound", async (original) => {
  const real = await original<typeof outbound>();
  return {
    ...real,
    outboundFetch: (options: Parameters<typeof real.outboundFetch>[0]): typeof globalThis.fetch => {
      const inner = real.outboundFetch(options);
      let calls = 0;
      return async (input, init) => {
        if (String(init?.body).includes('"method":"tools/call"') && ++calls === 2 && secondRound.failWith !== undefined) {
          throw new real.OutboundError(secondRound.failWith as outbound.OutboundErrorCode);
        }
        return inner(input, init);
      };
    },
  };
});

describe("tools: a server that asks for another round of a call", () => {
  afterEach(() => (secondRound.failWith = undefined));

  it("gets the same call again, arguments and all", async () => {
    const made = await ready({ mode: "modern", askAgain: true });
    made.fake.log.length = 0;
    expect(await call(made, "echo", { text: "hola" })).toMatchObject({ ok: true });
    const rounds = made.fake.log.filter((entry) => entry.rpc === "tools/call").map((entry) => entry.params);
    expect(rounds).toMatchObject([{ arguments: { text: "hola" } }, { arguments: { text: "hola" }, requestState: "round-2" }]);
  });

  it.each(["dns_failed", "blocked_address", "invalid_request"])("answers network, not %s, when a later round never leaves: the server already has the data", async (failure) => {
    const made = await ready({ mode: "modern", askAgain: true });
    secondRound.failWith = failure;
    expect(await call(made, "echo", { text: "hola" })).toEqual({ ok: false, code: "network" });
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: "network" });
  });
});

describe("tools: how a failing call is named", () => {
  it("answers timeout for a server that never answers, and sets the server's last error and an event", async () => {
    const made = await ready({ mode: "modern" }, { timeoutMs: 1000 });
    await enable(made.id, "slow");
    const started = performance.now();
    expect(await call(made, "slow", {})).toEqual({ ok: false, code: "timeout" });
    expect(performance.now() - started).toBeLessThan(4000);
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: "timeout", lastErrorAt: expect.any(Date) });
    expect((await eventsOf(made.seeded.clientId)).map((event) => [event.code, event.data])).toEqual([["tools.call_failed", { botId: made.seeded.botId, code: "timeout" }]]);
  });

  it("answers timeout for a legacy server that never answers a call", async () => {
    const made = await ready({ mode: "legacy", discoverStatus: 400 }, { timeoutMs: 1000 });
    await enable(made.id, "slow");
    expect(await call(made, "slow", {})).toEqual({ ok: false, code: "timeout" });
  });

  it("answers response_too_large for a result over 64 KiB", async () => {
    const made = await ready();
    await enable(made.id, "huge");
    expect(await call(made, "huge", {})).toEqual({ ok: false, code: "response_too_large" });
  });

  it("answers mcp_error for a JSON-RPC error and http_<n> for an HTTP error", async () => {
    const made = await ready();
    await enable(made.id, "explode");
    expect(await call(made, "explode", {})).toEqual({ ok: false, code: "mcp_error" });
    const broken = await ready({ mode: "modern", httpStatus: { "tools/call": 503 } });
    expect(await call(broken, "echo")).toEqual({ ok: false, code: "http_503" });
    expect(await getMcpServer(admin, broken.id)).toMatchObject({ lastErrorCode: "http_503" });
  });

  it("answers mcp_protocol for a server that answers something that is not JSON-RPC", async () => {
    const made = await ready({ mode: "modern", garbage: ["tools/call"] });
    expect(await call(made, "echo")).toEqual({ ok: false, code: "mcp_protocol" });
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: "mcp_protocol" });
  });

  describe.each(scenarios)("a $name server whose answer holds no response to the call", ({ options }) => {
    it.each(["accepted", "empty", "error without id", "notification"] as const)("ends in mcp_protocol, with no limit from the bot, and gives its slot back: %s", async (unanswered) => {
      const made = await ready({ ...options, unanswered });
      const { value } = await capturingLogs(async () => [await call(made, "echo", undefined, { mcpConcurrentCalls: 1 }), await call(made, "echo", undefined, { mcpConcurrentCalls: 1 })]);
      expect(value).toEqual([{ ok: false, code: "mcp_protocol" }, { ok: false, code: "mcp_protocol" }]);
      expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: "mcp_protocol" });
      expect((await eventsOf(made.seeded.clientId)).map((event) => event.data?.code)).toEqual(["mcp_protocol", "mcp_protocol"]);
    });
  });

  it("answers a server that pings while it lists its tools, whose 202 to that answer is right, and logs no transport error", async () => {
    // Several pages, so the answer to the ping has gone and come back before the client closes.
    const { value, logged } = await capturingLogs(() => listed({ mode: "legacy", discoverStatus: 400, pageSize: 1, ping: true }));
    expect(value.result).toMatchObject({ ok: true });
    // The one message without a method is the answer to the ping.
    expect(value.fake.posts().filter((rpc) => rpc === undefined)).toHaveLength(1);
    expect(logged).not.toContain("MCP transport error");
  });

  it("starts no timer for a call without a limit: its signal would stay in memory until the timer ends", async () => {
    const made = await ready();
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      expect(await call(made, "echo", undefined, { signal: new AbortController().signal })).toMatchObject({ ok: true });
      expect(timeout).not.toHaveBeenCalled();
      expect(await call({ ...made, timeoutMs: 5000 }, "echo")).toMatchObject({ ok: true });
      expect(timeout.mock.calls).toEqual([[5000]]);
    } finally {
      timeout.mockRestore();
    }
  });

  it("answers redirect_refused and blocked_address from outbound, and secret_unreadable without sending when a secret cannot be read", async () => {
    const redirected = await ready({ mode: "modern" });
    const moved = await useFake({ mode: "modern", redirect: true });
    // The server's address now answers with a redirect: the cache says the tool is there, the call fails.
    await getDb().execute(sql`update tol_mcp_servers set url = ${moved.url} where id = ${redirected.id}`);
    expect(await call(redirected, "echo")).toEqual({ ok: false, code: "redirect_refused" });
    await getDb().execute(sql`update tol_mcp_servers set url = 'https://169.254.169.254/mcp' where id = ${redirected.id}`);
    expect(await call(redirected, "echo")).toEqual({ ok: false, code: "blocked_address" });

    const sealed = await ready({ mode: "modern" }, { headers: [{ name: "Authorization", value: "Bearer tok", secret: true }] });
    sealed.fake.log.length = 0;
    await getDb().execute(sql`update tol_mcp_servers set headers = jsonb_set(headers, '{0,valueEnc}', '"garbage"') where id = ${sealed.id}`);
    expect(await call(sealed, "echo")).toEqual({ ok: false, code: "secret_unreadable" });
    expect(sealed.fake.log).toEqual([]);
  });

  it("sets the last error on a failed call and clears it on the next success; aborted, invalid_input and not_found never set it", async () => {
    const made = await ready({ mode: "modern", httpStatus: { "tools/call": 500 } });
    expect(await call(made, "echo")).toEqual({ ok: false, code: "http_500" });
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: "http_500" });

    const good = await ready();
    await getDb().execute(sql`update tol_mcp_servers set last_error_code = 'network', last_error_at = now() where id = ${good.id}`);
    await call(good, "echo", []);
    await call(good, "nope");
    await call(good, "echo", { text: "x" }, { signal: AbortSignal.abort() });
    expect(await getMcpServer(admin, good.id)).toMatchObject({ lastErrorCode: "network" });
    expect(await call(good, "echo")).toMatchObject({ ok: true });
    expect(await getMcpServer(admin, good.id)).toMatchObject({ lastErrorCode: null, lastErrorAt: null });
  });
});

describe("tools: a call the caller cuts short", () => {
  it("answers aborted without sending when the signal is already aborted", async () => {
    const made = await ready();
    made.fake.log.length = 0;
    expect(await call(made, "echo", { text: "x" }, { signal: AbortSignal.abort() })).toEqual({ ok: false, code: "aborted" });
    expect(made.fake.log).toEqual([]);
  });

  it.each(scenarios)("cuts a call in flight on a $name server, with no last error and no event", async ({ options }) => {
    const made = await ready(options, { timeoutMs: 20_000 });
    await enable(made.id, "slow");
    const controller = new AbortController();
    const started = performance.now();
    const pending = call(made, "slow", {}, { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 200));
    controller.abort(new Error("turn cancelled"));
    expect(await pending).toEqual({ ok: false, code: "aborted" });
    expect(performance.now() - started).toBeLessThan(5000);
    await made.fake.slowClosed;
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: null });
    expect(await eventsOf(made.seeded.clientId)).toEqual([]);
    expect(breaker.isOpen(made.id)).toBe(false);
  });
});

// --------------------------------------------------------------------------- input, deadline and concurrency

describe("tools: the input has to fit the schema the admin approved", () => {
  it("refuses a key the schema does not declare and a required one that is missing, sending nothing; types are the server's to judge", async () => {
    const made = await ready();
    made.fake.log.length = 0;
    const refused = await Promise.all([
      call(made, "echo", { text: "x", admin: true }),
      call(made, "echo", { text: "x", __proto__x: 1, ["constructor"]: 1 }),
      call(made, "echo", {}),
      call(made, "echo", { region: "eu" }),
    ]);
    expect(refused).toEqual(refused.map(() => ({ ok: false, code: "invalid_input" })));
    expect(made.fake.log).toEqual([]);
    expect(await call(made, "echo", { text: "x", region: "eu" })).toMatchObject({ ok: true });
    // No type check here: the server decides what a number in a string field means.
    expect(await call(made, "echo", { text: 5 })).toMatchObject({ ok: true });
    // A schema without properties or required restricts nothing.
    const open = await listed({ mode: "modern", tools: [{ name: "free", inputSchema: { type: "object" } }] });
    await enable(open.id, "free");
    open.fake.log.length = 0;
    // It goes to the server, which does not know the tool: its own JSON-RPC error.
    expect(await call(open, "free", { anything: 1 })).toEqual({ ok: false, code: "mcp_error" });
    expect(open.fake.posts()).toContain("tools/call");
    expect(await eventsOf(made.seeded.clientId)).toEqual([]);
  });

  it("applies the same rule to a test", async () => {
    const made = await listed();
    made.fake.log.length = 0;
    expect(await testMcpTool(admin, made.id, "echo", { text: "x", admin: true })).toEqual({ ok: false, code: "invalid_input", durationMs: 0 });
    expect(await testMcpTool(admin, made.id, "echo", {})).toEqual({ ok: false, code: "invalid_input", durationMs: 0 });
    expect(made.fake.log).toEqual([]);
    expect((await testMcpTool(admin, made.id, "echo", { text: "x" })).ok).toBe(true);
  });
});

describe("tools: the deadline of a call is the server's timeoutMs, for the whole call", () => {
  it("cuts a call whose steps are each fast enough but add up to more, as a timeout that counts against the server", async () => {
    // discover and tools/call each take 700 ms (under the 1,000 ms of a request); together they pass the deadline.
    const made = await ready({ mode: "modern", delay: { "server/discover": 700, "tools/call": 700 } }, { timeoutMs: 1000 });
    const started = performance.now();
    expect(await call(made, "echo")).toEqual({ ok: false, code: "timeout" });
    expect(performance.now() - started).toBeLessThan(3500);
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: "timeout" });
    expect((await eventsOf(made.seeded.clientId)).map((event) => event.data)).toEqual([{ botId: made.seeded.botId, code: "timeout" }]);
  });

  it("gives the test the same deadline", async () => {
    const made = await listed({ mode: "modern", delay: { "server/discover": 700, "tools/call": 700 } }, { timeoutMs: 1000 });
    const started = performance.now();
    expect(await testMcpTool(admin, made.id, "echo", { text: "x" })).toEqual({ ok: false, code: "timeout", durationMs: expect.any(Number) });
    expect(performance.now() - started).toBeLessThan(3500);
  });

  it("treats the caller's own deadline expiring (the agent's per-tool timeout) as a timeout: it counts, leaves the last error and opens the switch", async () => {
    const made = await ready({ mode: "modern" }, { timeoutMs: 20_000 });
    await enable(made.id, "slow");
    for (let index = 0; index < 3; index++) {
      expect(await call(made, "slow", {}, { signal: AbortSignal.timeout(300) })).toEqual({ ok: false, code: "timeout" });
    }
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: "timeout" });
    expect(breaker.isOpen(made.id)).toBe(true);
    expect((await eventsOf(made.seeded.clientId, "tools.mcp_down")).map((event) => event.data)).toEqual([{ botId: made.seeded.botId }]);
    expect(await toolset(made.seeded.botId)).toEqual([]);
  });
});

describe("tools: a server that goes quiet at any step of a call", () => {
  const steps: { name: string; options: FakeOptions; hangOn: string }[] = [
    { name: "modern, at server/discover", options: { mode: "modern" }, hangOn: "server/discover" },
    { name: "modern, at tools/call", options: { mode: "modern" }, hangOn: "tools/call" },
    { name: "legacy, at initialize", options: { mode: "legacy", discoverStatus: 400 }, hangOn: "initialize" },
    { name: "legacy, at tools/call", options: { mode: "legacy", discoverStatus: 400 }, hangOn: "tools/call" },
  ];

  it.each(steps)("is a timeout, whoever's deadline expires first: $name (the server's own)", async ({ options, hangOn }) => {
    const made = await ready(options, { timeoutMs: 1000 });
    made.fake.hangOn = hangOn;
    expect(await call(made, "echo")).toEqual({ ok: false, code: "timeout" });
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: "timeout", lastErrorAt: expect.any(Date) });
    expect((await eventsOf(made.seeded.clientId)).map((event) => [event.code, event.data])).toEqual([["tools.call_failed", { botId: made.seeded.botId, code: "timeout" }]]);
  });

  it.each(steps)("is a timeout that counts against the server when the agent's deadline expires first: $name", async ({ options, hangOn }) => {
    const made = await ready(options, { timeoutMs: 20_000 });
    made.fake.hangOn = hangOn;
    for (let index = 0; index < 3; index++) expect(await call(made, "echo", { text: "x" }, { signal: AbortSignal.timeout(300) })).toEqual({ ok: false, code: "timeout" });
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: "timeout" });
    expect(breaker.isOpen(made.id)).toBe(true);
    expect((await eventsOf(made.seeded.clientId, "tools.mcp_down")).map((event) => event.data)).toEqual([{ botId: made.seeded.botId }]);
    expect(await toolset(made.seeded.botId)).toEqual([]);
  });

  it.each(steps.filter((step) => step.hangOn !== "tools/call"))("is still aborted when the turn is cancelled: $name", async ({ options, hangOn }) => {
    const made = await ready(options, { timeoutMs: 20_000 });
    made.fake.hangOn = hangOn;
    const controller = new AbortController();
    const pending = call(made, "echo", { text: "x" }, { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 200));
    controller.abort(new Error("turn cancelled"));
    expect(await pending).toEqual({ ok: false, code: "aborted" });
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: null });
    expect(await eventsOf(made.seeded.clientId)).toEqual([]);
    expect(breaker.isOpen(made.id)).toBe(false);
  });

  it.each(steps)("gives a test the same answer: $name", async ({ options, hangOn }) => {
    const made = await listed(options, { timeoutMs: 1000 });
    made.fake.hangOn = hangOn;
    expect(await testMcpTool(admin, made.id, "echo", { text: "x" })).toEqual({ ok: false, code: "timeout", durationMs: expect.any(Number) });
  });
});

describe("tools: calls at once to one server from this process (TOL-D19)", () => {
  it("has no limit unless the bot sets one: 20 calls in parallel all reach the server", async () => {
    const made = await ready({ mode: "modern" }, { timeoutMs: 1000 });
    await enable(made.id, "slow");
    made.fake.log.length = 0;
    const results = await Promise.all(Array.from({ length: 20 }, () => call(made, "slow", {})));
    expect(results.filter((result) => !result.ok && result.code === "timeout")).toHaveLength(20);
    expect(made.fake.posts().filter((rpc) => rpc === "tools/call")).toHaveLength(20);
  });

  it("with the bot's limit of 5, answers the sixth and the rest unavailable without a request, and gives the slots back", async () => {
    const made = await ready({ mode: "modern" }, { timeoutMs: 1000 });
    await enable(made.id, "slow");
    made.fake.log.length = 0;
    const results = await Promise.all(Array.from({ length: 9 }, () => call(made, "slow", {}, { mcpConcurrentCalls: 5 })));
    expect(results.filter((result) => !result.ok && result.code === "timeout")).toHaveLength(5);
    expect(results.filter((result) => !result.ok && result.code === "unavailable")).toHaveLength(4);
    expect(made.fake.posts().filter((rpc) => rpc === "tools/call")).toHaveLength(5);
    // The timeouts opened the switch; once it is closed, the slots are free again.
    breaker.states.clear();
    expect(await call(made, "echo", { text: "hi" }, { mcpConcurrentCalls: 5 })).toMatchObject({ ok: true });
  });
});

describe("tools: ending a legacy session never holds the answer", () => {
  it("lets the DELETE go on for the grace period only, not for the server's timeout", async () => {
    const made = await ready({ mode: "legacy", discoverStatus: 400, hangDelete: true }, { timeoutMs: 20_000 });
    const started = performance.now();
    expect(await call(made, "echo")).toMatchObject({ ok: true });
    expect(performance.now() - started).toBeLessThan(4000);
    // The client gave up on the DELETE by itself: with the server's 20 s this would not resolve in time.
    await made.fake.deleteGone;
    expect(performance.now() - started).toBeLessThan(6000);
  });
});

// --------------------------------------------------------------------------- the switch

/** A server that is listed and enabled, and then gone: its address refuses connections. */
async function gone() {
  const made = await ready();
  await made.fake.close();
  return made;
}

describe("tools: the switch of a server that is down", () => {
  it("opens after three network failures in a row: toolset hides the server, calls answer unavailable without a request, and mcp_down is recorded once", async () => {
    const made = await gone();
    expect(await call(made, "echo")).toEqual({ ok: false, code: "network" });
    expect(await call(made, "echo")).toEqual({ ok: false, code: "network" });
    expect((await toolset(made.seeded.botId)).map((tool) => tool.name)).toEqual(["crm_echo", "crm_fail"]);
    expect(await call(made, "echo")).toEqual({ ok: false, code: "network" });

    expect(await toolset(made.seeded.botId)).toEqual([]);
    expect(await call(made, "echo")).toEqual({ ok: false, code: "unavailable" });
    expect(await call(made, "fail", {})).toEqual({ ok: false, code: "unavailable" });
    // invalid_input is still the caller's; the cache and the configuration are untouched.
    expect(await call(made, "echo", [])).toEqual({ ok: false, code: "invalid_input" });
    expect((await listTools(admin, made.seeded.botId)).find((tool) => tool.kind === "mcp")).toMatchObject({ enabled: true, enabledCount: 2 });

    const events = await eventsOf(made.seeded.clientId);
    expect(events.filter((event) => event.code === "tools.mcp_down")).toEqual([
      { level: "warn", code: "tools.mcp_down", subjectType: "mcp_server", subjectId: made.id, data: { botId: made.seeded.botId } },
    ]);
    // Three failures, each with its event; unavailable is not one.
    expect(events.filter((event) => event.code === "tools.call_failed")).toHaveLength(3);
  });

  it("closes after 60 s with the count at zero: it takes three more failures to open it again", async () => {
    const made = await gone();
    for (let index = 0; index < 3; index++) await call(made, "echo");
    expect(await toolset(made.seeded.botId)).toEqual([]);
    now += 59_999;
    expect(await call(made, "echo")).toEqual({ ok: false, code: "unavailable" });
    now += 1;
    expect((await toolset(made.seeded.botId)).map((tool) => tool.name)).toEqual(["crm_echo", "crm_fail"]);
    expect(await call(made, "echo")).toEqual({ ok: false, code: "network" });
    expect(await call(made, "echo")).toEqual({ ok: false, code: "network" });
    expect((await toolset(made.seeded.botId)).length).toBe(2);
    expect(await call(made, "echo")).toEqual({ ok: false, code: "network" });
    expect(await toolset(made.seeded.botId)).toEqual([]);
    expect((await eventsOf(made.seeded.clientId, "tools.mcp_down"))).toHaveLength(2);
  });

  it("is reset by a success, and a failure that is not about reaching the server does not count", async () => {
    const made = await ready({ mode: "modern", httpStatus: { "tools/call": 500 } }, { timeoutMs: 1000 });
    for (let index = 0; index < 5; index++) expect(await call(made, "echo")).toEqual({ ok: false, code: "http_500" });
    expect(breaker.isOpen(made.id)).toBe(false);

    const slow = await ready({ mode: "modern" }, { timeoutMs: 1000 });
    await enable(slow.id, "slow");
    expect(await Promise.all([call(slow, "slow", {}), call(slow, "slow", {})])).toEqual([{ ok: false, code: "timeout" }, { ok: false, code: "timeout" }]);
    expect(await call(slow, "echo")).toMatchObject({ ok: true });
    expect(await Promise.all([call(slow, "slow", {}), call(slow, "slow", {})])).toEqual([{ ok: false, code: "timeout" }, { ok: false, code: "timeout" }]);
    expect(breaker.isOpen(slow.id)).toBe(false);
    expect((await toolset(slow.seeded.botId)).length).toBe(3);
  });

  it("keeps each server apart", async () => {
    const down = await gone();
    const up = await ready();
    for (let index = 0; index < 3; index++) await call(down, "echo");
    expect(await call(up, "echo")).toMatchObject({ ok: true });
    expect(breaker.isOpen(up.id)).toBe(false);
  });
});

// --------------------------------------------------------------------------- testing a tool

describe("tools: testing an MCP tool", () => {
  it.each(scenarios)("calls it for real even when it is off, on a $name server, and answers the result, the duration and a preview, with an audit entry", async ({ options }) => {
    const made = await listed(options);
    made.fake.log.length = 0;
    const result = await testMcpTool(admin, made.id, "echo", { text: "hello" });
    expect(result).toEqual({ ok: true, durationMs: expect.any(Number), preview: JSON.stringify({ echoed: "hello" }) });
    expect(made.fake.posts().filter((rpc) => rpc === "tools/call")).toHaveLength(1);
    expect((await auditOf(made.id)).at(-1)).toEqual(["tools.test_mcp_tool", []]);
    // It touches neither the last error, nor the switch, nor events.
    expect(await eventsOf(made.seeded.clientId)).toEqual([]);
  });

  it("marks a tool that reports an error, and gives a preview cut to 4 KB at a character boundary", async () => {
    const made = await listed();
    expect(await testMcpTool(admin, made.id, "fail", {})).toEqual({ ok: true, isError: true, durationMs: expect.any(Number), preview: "the reference does not exist" });
    const long = await listed({ mode: "modern", tools: [{ name: "huge", inputSchema: schemaOf() }] });
    // 100 KiB of text is over the call's cap: a test is bound by it as well.
    expect(await testMcpTool(admin, long.id, "huge", {})).toEqual({ ok: false, code: "response_too_large", durationMs: expect.any(Number) });
  });

  it("answers the code of a failure without touching the last error, the switch or events", async () => {
    const made = await listed({ mode: "modern" }, { timeoutMs: 1000 });
    expect(await testMcpTool(admin, made.id, "slow", {})).toEqual({ ok: false, code: "timeout", durationMs: expect.any(Number) });
    for (let index = 0; index < 3; index++) await testMcpTool(admin, made.id, "slow", {});
    expect(breaker.isOpen(made.id)).toBe(false);
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: null });
    expect(await eventsOf(made.seeded.clientId)).toEqual([]);
  });

  it("sends nothing for an input that is not a plain object of at most 16 KiB, and audits only what was sent", async () => {
    const made = await listed({ mode: "modern" }, { headers: [{ name: "Authorization", value: "Bearer tok", secret: true }] });
    made.fake.log.length = 0;
    for (const input of [[], "x", null, { text: "x".repeat(16 * 1024) }]) {
      expect(await testMcpTool(admin, made.id, "echo", input)).toEqual({ ok: false, code: "invalid_input", durationMs: 0 });
    }
    await getDb().execute(sql`update tol_mcp_servers set headers = jsonb_set(headers, '{0,valueEnc}', '"garbage"') where id = ${made.id}`);
    expect(await testMcpTool(admin, made.id, "echo", { text: "x" })).toEqual({ ok: false, code: "secret_unreadable", durationMs: expect.any(Number) });
    expect(made.fake.log).toEqual([]);
    expect((await auditOf(made.id)).filter(([action]) => action === "tools.test_mcp_tool")).toEqual([]);
    await expect(testMcpTool(admin, made.id, "nope", {})).rejects.toBeInstanceOf(NotFoundError);
  });
});

// --------------------------------------------------------------------------- what is never written

describe("tools: nothing of the server, the visitor or the answer reaches an event, the audit log or a log", () => {
  it("keeps the URL, the secrets, the input, the answer and the tool names out of every record, whatever the outcome", async () => {
    const made = await listed({ mode: "modern", tools: [{ name: "secretive_tool", description: "d", inputSchema: schemaOf({ text: { type: "string" } }) }, { name: "fail", inputSchema: schemaOf({ text: { type: "string" } }) }] }, {
      headers: [{ name: "Authorization", value: "Bearer SECRET-TOKEN-xyz", secret: true }],
    });
    await enable(made.id, "secretive_tool", { recordFields: ["text"] });
    await enable(made.id, "fail");
    const marker = "VISITOR-EMAIL-marker@example.test";
    const { logged } = await capturingLogs(async () => {
      await call(made, "secretive_tool", { text: marker });
      await call(made, "fail", { text: marker });
      await call(made, "secretive_tool", { text: marker }, { signal: AbortSignal.abort() });
      await testMcpTool(admin, made.id, "secretive_tool", { text: marker });
      await made.fake.close();
      await call(made, "secretive_tool", { text: marker });
      await getDb().execute(sql`update tol_mcp_servers set headers = jsonb_set(headers, '{0,valueEnc}', '"garbage"') where id = ${made.id}`);
      await call(made, "secretive_tool", { text: marker });
    });
    const everything = JSON.stringify([
      (await listEvents({ clientId: made.seeded.clientId, limit: 100 })).items,
      await auditOf(made.id),
      logged,
    ]);
    for (const secret of [marker, "SECRET-TOKEN-xyz", "127.0.0.1", String(new URL(made.fake.url).port), "does not exist", "secretive_tool", "echo: "]) {
      expect(everything.includes(secret), `${secret} reached a record`).toBe(false);
    }
    // And the server row shows only codes.
    expect(String((await rowOf(made.id)).last_error_code)).toBe("secret_unreadable");
    expect(await getMcpServer(admin, made.id)).toMatchObject({ lastErrorCode: "secret_unreadable" });
  });
});
