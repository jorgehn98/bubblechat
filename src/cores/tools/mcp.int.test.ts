import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { updateSettings } from "@/cores/instance";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { breaker } from "./internal/breaker";
import { ForbiddenError, NotFoundError, type InvalidInputError } from "@/platform/domain";

import {
  deleteMcpServer,
  getMcpServer,
  listTools,
  refreshMcpJob,
  refreshMcpServer,
  refreshMcpServers,
  setMcpToolOptions,
  testMcpTool,
  TOOL_LIMITS,
  toolset,
  upsertHttpTool,
  upsertMcpServer,
  type McpServerInput,
} from ".";
import type { FakeOptions } from "./internal/test-kit";
import { admin, asClient, auditOf, capturingLogs, enable, eventsOf, fieldsOf, listed, many, rowOf, saveServer, schemaOf, seedBot, toolOf, toolsOf, useFake, useMcpTestHooks, webhook } from "./internal/test-kit-db";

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

/** A tool whose description carries hidden characters and a wall of blank lines around `text`. */
const noisy = (text: string) => ({ name: "t", description: `${text}\u200b\n\n\n\n${String.fromCodePoint(0xe0041)}`, inputSchema: schemaOf() });

const scenarios: { name: string; options: FakeOptions; version: string }[] = [
  { name: "modern 2026-07-28", options: { mode: "modern" }, version: "2026-07-28" },
  { name: "legacy 2025-11-25 (discover refused with HTTP 400)", options: { mode: "legacy", discoverStatus: 400 }, version: "2025-11-25" },
  { name: "legacy 2025-11-25 (discover refused with HTTP 200)", options: { mode: "legacy", discoverStatus: 200 }, version: "2025-11-25" },
];

// --------------------------------------------------------------------------- refreshing

describe.each(scenarios)("tools: refreshing the cache of a $name server", ({ options, version }) => {
  it("stores the negotiated version and the server's name, lists every tool off and audits without fields", async () => {
    const { seeded, id, result } = await listed({ ...options, serverInfo: { name: "Fake\u0007 MCP", version: "9.8.7" } });
    expect(result).toEqual({
      ok: true,
      protocolVersion: version,
      serverName: "Fake MCP",
      serverVersion: "9.8.7",
      added: ["echo", "explode", "fail", "huge", "slow"],
      changed: [],
      removed: [],
    });
    const config = await getMcpServer(admin, id);
    expect(config).toMatchObject({ protocolVersion: version, serverName: "Fake MCP", serverVersion: "9.8.7", lastErrorCode: null, lastErrorAt: null, enabled: true, prefix: "crm" });
    expect(config.refreshedAt).toBeInstanceOf(Date);
    expect(config.tools.map((tool) => [tool.remoteName, tool.exposedName, tool.supported, tool.enabled, tool.personalData, tool.recordFields])).toEqual([
      ["echo", "crm_echo", true, false, false, []],
      ["explode", "crm_explode", true, false, false, []],
      ["fail", "crm_fail", true, false, false, []],
      ["huge", "crm_huge", true, false, false, []],
      ["slow", "crm_slow", true, false, false, []],
    ]);
    expect(config.tools[0]).toMatchObject({ description: "Echoes the text back", inputSchema: { type: "object", required: ["text"] } });
    expect(config.tools[0]?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(await listTools(admin, seeded.botId)).toEqual([
      {
        kind: "mcp",
        id,
        prefix: "crm",
        host: new URL(config.url).host,
        enabled: true,
        toolCount: 5,
        enabledCount: 0,
        changedCount: 0,
        protocolVersion: version,
        serverName: "Fake MCP",
        lastErrorCode: null,
        lastErrorAt: null,
        refreshedAt: config.refreshedAt,
        updatedAt: expect.any(Date),
      },
    ]);
    expect(await auditOf(id)).toEqual([
      ["tools.create_mcp_server", []],
      ["tools.refresh_mcp_server", []],
    ]);
    expect(await eventsOf(seeded.clientId)).toEqual([]);
  });

  it("sends the stored headers with their secrets decrypted, and follows the pages of the listing", async () => {
    const { fake, id } = await listed(
      { ...options, pageSize: 2 },
      { headers: [{ name: "Authorization", value: "Bearer tok-1", secret: true }, { name: "X-Env", value: "prod", secret: false }] },
    );
    expect((await toolsOf(id)).map((tool) => tool.remoteName)).toEqual(["echo", "explode", "fail", "huge", "slow"]);
    const requests = fake.log.filter((entry) => entry.http === "POST");
    expect(requests.some((entry) => entry.rpc === "tools/list" && entry.params?.["cursor"] === "2")).toBe(true);
    expect(requests.every((entry) => entry.headers.authorization === "Bearer tok-1" && entry.headers["x-env"] === "prod")).toBe(true);
  });
});

describe("tools: how a refresh merges the listing into the cache", () => {
  it("changes nothing when the listing has not changed", async () => {
    const { id } = await listed();
    const before = await toolsOf(id);
    expect(await refreshMcpServer(admin, id)).toMatchObject({ ok: true, added: [], changed: [], removed: [] });
    expect(await toolsOf(id)).toEqual(before);
  });

  it("disables an enabled tool whose text changed and keeps what it was; a disabled one only changes; a gone one is dropped; events count and name nothing", async () => {
    const { seeded, fake, id } = await listed();
    await enable(id, "echo", { personalData: true, recordFields: ["text"] });
    await enable(id, "fail");
    const original = (await toolOf(id, "echo"))!;
    fake.tools = [
      { name: "echo", description: "Echoes the text, louder", inputSchema: original.inputSchema },
      fake.tools.find((tool) => tool.name === "fail")!,
      { name: "extra", description: "New one", inputSchema: schemaOf() },
    ];
    expect(await refreshMcpServer(admin, id)).toMatchObject({ ok: true, added: ["extra"], changed: ["echo"], removed: ["explode", "huge", "slow"] });

    const echo = await toolOf(id, "echo");
    expect(echo).toMatchObject({
      enabled: false,
      personalData: true,
      recordFields: ["text"],
      description: "Echoes the text, louder",
      previous: { description: "Echoes the text back", inputSchema: original.inputSchema },
    });
    expect(await toolOf(id, "fail")).toMatchObject({ enabled: true });
    expect(await toolOf(id, "extra")).toMatchObject({ enabled: false, supported: true });
    expect((await toolsOf(id)).map((tool) => tool.remoteName)).toEqual(["echo", "extra", "fail"]);
    expect((await listTools(admin, seeded.botId))[0]).toMatchObject({ toolCount: 3, enabledCount: 1, changedCount: 1 });
    const events = await eventsOf(seeded.clientId);
    expect(events.map((event) => [event.code, event.subjectType, event.subjectId, event.data])).toEqual([
      ["tools.mcp_tool_changed", "mcp_server", id, { botId: seeded.botId, count: 1 }],
      ["tools.mcp_tool_removed", "mcp_server", id, { botId: seeded.botId, count: 3 }],
    ]);
    expect(JSON.stringify(events)).not.toMatch(/echo|explode|huge|slow/);

    // A tool changed while it is off is updated without an event.
    fake.tools = fake.tools.map((tool) => (tool.name === "extra" ? { ...tool, description: "New one, reworded" } : tool));
    expect(await refreshMcpServer(admin, id)).toMatchObject({ ok: true, changed: ["extra"] });
    expect(await toolOf(id, "extra")).toMatchObject({ description: "New one, reworded", enabled: false });
    expect(await eventsOf(seeded.clientId, "tools.mcp_tool_changed")).toHaveLength(1);

    // Enabling is the admin approving the new text: the old one goes.
    await enable(id, "echo", { personalData: true, recordFields: ["text"] });
    expect(await toolOf(id, "echo")).not.toHaveProperty("previous");
  });

  it("reaches toolset only with the fingerprint the admin approved: a change takes the tool out until it is enabled again", async () => {
    const { seeded, fake, id } = await listed();
    await enable(id, "echo");
    expect((await toolset(seeded.botId)).map((tool) => tool.name)).toEqual(["crm_echo"]);
    fake.tools = fake.tools.map((tool) => (tool.name === "echo" ? { ...tool, inputSchema: schemaOf({ text: { type: "string" }, extra: { type: "number" } }) } : tool));
    await refreshMcpServer(admin, id);
    expect(await toolset(seeded.botId)).toEqual([]);
    await enable(id, "echo");
    expect((await toolset(seeded.botId)).map((tool) => tool.name)).toEqual(["crm_echo"]);
  });

  it("drops a recordField the new schema no longer has", async () => {
    const { fake, id } = await listed();
    await enable(id, "echo", { recordFields: ["text", "region"] });
    fake.tools = fake.tools.map((tool) => (tool.name === "echo" ? { ...tool, inputSchema: schemaOf({ text: { type: "string" } }) } : tool));
    await refreshMcpServer(admin, id);
    expect(await toolOf(id, "echo")).toMatchObject({ recordFields: ["text"], enabled: false });
  });

  it("leaves unsupported the tools whose schema is too big, too deep or not an object, and the ones whose name is taken", async () => {
    const seeded = await seedBot();
    await upsertHttpTool(admin, seeded.botId, webhook("crm_wh"));
    const fake = await useFake({
      mode: "modern",
      tools: [
        { name: "huge_schema", inputSchema: { type: "object", description: "x".repeat(17 * 1024) } },
        { name: "deep", inputSchema: { type: "object", a: { b: { c: { d: { e: { f: { g: 1 } } } } } } } },
        { name: "scalar", inputSchema: { type: "string" } },
        { name: "Get-Item", inputSchema: schemaOf() },
        { name: "get_item", inputSchema: schemaOf() },
        { name: "wh", inputSchema: schemaOf() },
        { name: "fine", inputSchema: schemaOf() },
      ],
    });
    const { id } = await saveServer(seeded, fake);
    await refreshMcpServer(admin, id);
    const outcome = (await toolsOf(id)).map((tool) => [tool.remoteName, tool.exposedName, tool.supported, tool.reason]);
    expect(outcome).toEqual([
      ["Get-Item", "crm_get_item", true, undefined],
      ["deep", "crm_deep", false, "schema_too_large"],
      ["fine", "crm_fine", true, undefined],
      ["get_item", "crm_get_item", false, "name_conflict"],
      ["huge_schema", "crm_huge_schema", false, "schema_too_large"],
      ["scalar", "crm_scalar", false, "invalid_schema"],
      ["wh", "crm_wh", false, "name_conflict"],
    ]);
    expect(await toolOf(id, "huge_schema")).toMatchObject({ inputSchema: { type: "object" } });
    expect(await fieldsOf(enable(id, "deep"))).toEqual({ enabled: "unsupported" });
    expect(await fieldsOf(enable(id, "get_item"))).toEqual({ enabled: "unsupported" });
    await enable(id, "fine");
  });

  it("marks a tool whose name is a built-in's unsupported, and a webhook can no longer take a name an MCP tool has", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", tools: [{ name: "knowledge", inputSchema: schemaOf() }, { name: "catalogue", inputSchema: schemaOf() }, { name: "other", inputSchema: schemaOf() }] });
    const { id } = await saveServer(seeded, fake, { prefix: "search" });
    await refreshMcpServer(admin, id);
    expect((await toolsOf(id)).map((tool) => [tool.exposedName, tool.supported, tool.reason])).toEqual([
      ["search_catalogue", false, "name_conflict"],
      ["search_knowledge", false, "name_conflict"],
      ["search_other", true, undefined],
    ]);
    expect(await fieldsOf(upsertHttpTool(admin, seeded.botId, webhook("search_other")))).toEqual({ name: "duplicate" });
    // A name that is only unsupported is free: nobody sees it.
    await upsertHttpTool(admin, seeded.botId, webhook("search_catalogue_x"));
  });

  it("lists a tool whose schema is nested beyond any limit as unsupported, and every other tool as usual", async () => {
    const seeded = await seedBot();
    // About 220 KB of brackets: it fits the 256 KiB of a response, and no one should have to walk it.
    const deep = `${"[".repeat(110_000)}${"]".repeat(110_000)}`;
    const raw = `[{"name":"deep","description":"d","inputSchema":{"type":"object","x":${deep}}},{"name":"fine","description":"f","inputSchema":{"type":"object"}}]`;
    const fake = await useFake({ mode: "modern", rawTools: raw });
    const { id } = await saveServer(seeded, fake);
    expect(await refreshMcpServer(admin, id)).toMatchObject({ ok: true, added: ["deep", "fine"] });
    expect((await toolsOf(id)).map((tool) => [tool.remoteName, tool.supported, tool.reason])).toEqual([
      ["deep", false, "schema_too_large"],
      ["fine", true, undefined],
    ]);
    expect(await getMcpServer(admin, id)).toMatchObject({ lastErrorCode: null });
  });

  it("leaves a tool with hidden text in its schema unsupported, strips it from the description, and logs once for a server that raises an error per tool", async () => {
    const seeded = await seedBot();
    const tag = String.fromCodePoint(0xe0041);
    const bad = Array.from({ length: 40 }, (_, index) => ({
      name: `bad${index}`,
      inputSchema: { type: "object", properties: { a: { type: "string", "x-mcp-header": "not a token" } } },
    }));
    const fake = await useFake({
      mode: "modern",
      tools: [
        { name: "tagged", description: `Looks up orders${tag}\u200b`, inputSchema: { type: "object", description: `Orders${tag}` } },
        { name: "clean", description: `Looks up orders${tag}\u200b`, inputSchema: schemaOf() },
        ...bad,
      ],
    });
    const { id } = await saveServer(seeded, fake);
    const { value, logged } = await capturingLogs(() => refreshMcpServer(admin, id));
    expect(value).toMatchObject({ ok: true });
    expect(await toolOf(id, "tagged")).toMatchObject({ supported: false, reason: "invalid_schema", description: "Looks up orders" });
    expect(await toolOf(id, "clean")).toMatchObject({ supported: true, description: "Looks up orders" });
    // The SDK drops each tool with a bad annotation and reports each one: one line, with ids and a code.
    expect(logged.match(/MCP transport error/g)).toHaveLength(1);
    expect(logged).toContain(`server=${id}`);
    expect(logged).not.toContain("not a token");
  });

  it("treats a server that has not changed as unchanged even when its text carries hidden characters, and as changed only when the visible text differs", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", tools: [noisy("Looks up orders")] });
    const { id } = await saveServer(seeded, fake);
    await refreshMcpServer(admin, id);
    await enable(id, "t");
    expect((await toolOf(id, "t"))?.description).toBe("Looks up orders");
    expect(await refreshMcpServer(admin, id)).toMatchObject({ ok: true, changed: [] });
    expect(await toolOf(id, "t")).toMatchObject({ enabled: true });
    // Different hidden characters around the same visible text are the same tool; different visible text is not.
    fake.tools = [{ name: "t", description: "Looks up orders\u2028\ufe00", inputSchema: schemaOf() }];
    expect(await refreshMcpServer(admin, id)).toMatchObject({ ok: true, changed: [] });
    fake.tools = [noisy("Looks up shipments")];
    expect(await refreshMcpServer(admin, id)).toMatchObject({ ok: true, changed: ["t"] });
    expect(await toolOf(id, "t")).toMatchObject({ enabled: false, previous: { description: "Looks up orders" } });
  });

  it("keeps the first definition of a name that comes twice, even across pages", async () => {
    const seeded = await seedBot();
    const fake = await useFake({
      mode: "modern",
      pageSize: 1,
      tools: [
        { name: "twin", description: "first", inputSchema: schemaOf() },
        { name: "other", description: "other", inputSchema: schemaOf() },
        { name: "twin", description: "second", inputSchema: schemaOf() },
      ],
    });
    const { id } = await saveServer(seeded, fake);
    await refreshMcpServer(admin, id);
    expect(await toolsOf(id)).toHaveLength(2);
    expect(await toolOf(id, "twin")).toMatchObject({ description: "first" });
  });

  it("cuts a description to 2,000 characters", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", tools: [{ name: "long", description: "d".repeat(5000), inputSchema: schemaOf() }] });
    const { id } = await saveServer(seeded, fake);
    await refreshMcpServer(admin, id);
    expect((await toolOf(id, "long"))?.description).toHaveLength(2000);
  });

  it("lists 100 tools and refuses 101, keeping the cache, the code and an event", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", tools: many(100), pageSize: 40 });
    const { id } = await saveServer(seeded, fake);
    expect(await refreshMcpServer(admin, id)).toMatchObject({ ok: true });
    expect(await toolsOf(id)).toHaveLength(100);
    await enable(id, "t000");

    fake.tools = many(101);
    expect(await refreshMcpServer(admin, id)).toEqual({ ok: false, code: "too_many_tools" });
    expect(await toolsOf(id)).toHaveLength(100);
    expect(await toolOf(id, "t000")).toMatchObject({ enabled: true });
    expect(await getMcpServer(admin, id)).toMatchObject({ lastErrorCode: "too_many_tools", lastErrorAt: expect.any(Date) });
    expect((await eventsOf(seeded.clientId, "tools.mcp_refresh_failed")).map((event) => [event.subjectType, event.subjectId, event.level, event.data])).toEqual([
      ["mcp_server", id, "warn", { botId: seeded.botId, code: "too_many_tools" }],
    ]);
    // The next good refresh clears the error.
    fake.tools = many(3);
    await refreshMcpServer(admin, id);
    expect(await getMcpServer(admin, id)).toMatchObject({ lastErrorCode: null, lastErrorAt: null });
  });

  it("refuses a listing over 256 KiB across pages, and a single page over the cap as response_too_large", async () => {
    const seeded = await seedBot();
    // 50 tools of 6,000 characters in pages of ten: each page fits, together they do not.
    const fake = await useFake({ mode: "modern", tools: many(50, { description: "d".repeat(6000) }), pageSize: 10 });
    const { id } = await saveServer(seeded, fake);
    expect(await refreshMcpServer(admin, id)).toEqual({ ok: false, code: "listing_too_large" });
    expect(await toolsOf(id)).toEqual([]);

    const single = await useFake({ mode: "modern", tools: many(60, { description: "d".repeat(6000) }) });
    const other = await saveServer(seeded, single, { prefix: "big" });
    expect(await refreshMcpServer(admin, other.id)).toEqual({ ok: false, code: "response_too_large" });
  });

  it("keeps the cache when the server cannot be reached, and says why", async () => {
    const { seeded, fake, id } = await listed();
    await enable(id, "echo");
    await fake.close();
    expect(await refreshMcpServer(admin, id)).toEqual({ ok: false, code: "network" });
    expect(await toolOf(id, "echo")).toMatchObject({ enabled: true });
    expect(await getMcpServer(admin, id)).toMatchObject({ lastErrorCode: "network", serverName: "fake-mcp" });
    expect(await eventsOf(seeded.clientId, "tools.mcp_refresh_failed")).toHaveLength(1);
  });

  it("gives up on a server that never answers, at the server's timeout", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", hangOn: "tools/list" });
    const { id } = await saveServer(seeded, fake, { timeoutMs: 1000 });
    expect(await refreshMcpServer(admin, id)).toEqual({ ok: false, code: "timeout" });
  });

  it("gives up after three times the server's timeout in all, even if every page is answered in time", async () => {
    const seeded = await seedBot();
    // Five pages of 700 ms: none passes the 1,000 ms of a request, together they pass the 3,000 ms of the whole listing.
    const fake = await useFake({ mode: "modern", tools: many(5), pageSize: 1, delay: { "tools/list": 700 } });
    const { id } = await saveServer(seeded, fake, { timeoutMs: 1000 });
    const started = performance.now();
    expect(await refreshMcpServer(admin, id)).toEqual({ ok: false, code: "timeout" });
    expect(performance.now() - started).toBeLessThan(5000);
    expect(await toolsOf(id)).toEqual([]);
    expect(await getMcpServer(admin, id)).toMatchObject({ lastErrorCode: "timeout" });
  });

  it.each([
    ["a redirect", { redirect: true }, "redirect_refused"],
    ["an HTTP error", { httpStatus: { "tools/list": 502 } }, "http_502"],
  ] as [string, Partial<FakeOptions>, string][])("names the failure of a server that answers with %s", async (_, extra, code) => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", ...extra });
    const { id } = await saveServer(seeded, fake, { timeoutMs: 2000 });
    expect(await refreshMcpServer(admin, id)).toEqual({ ok: false, code });
  });

  it("does not merge the listing of an address the admin has since replaced", async () => {
    const seeded = await seedBot();
    const slow = await useFake({ mode: "modern", tools: many(3), delay: { "tools/list": 600 } });
    const next = await useFake({ mode: "modern", tools: many(2) });
    const { id } = await saveServer(seeded, slow);
    const pending = refreshMcpServer(admin, id);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await upsertMcpServer(admin, seeded.botId, { id, prefix: "crm", url: next.url, headers: [], enabled: true });
    expect(await pending).toEqual({ ok: false, code: "server_changed" });
    expect(await toolsOf(id)).toEqual([]);
    expect(await getMcpServer(admin, id)).toMatchObject({ refreshedAt: null, lastErrorCode: null });
  });
});

// --------------------------------------------------------------------------- commands

describe("tools: saving an MCP server", () => {
  it("answers every field that is wrong in one go", async () => {
    const seeded = await seedBot();
    const fake = await useFake();
    const save = (over: Partial<McpServerInput>) => saveServer(seeded, fake, over);
    expect(await fieldsOf(save({ url: "" }))).toEqual({ url: "required" });
    expect(await fieldsOf(save({ url: `https://127.0.0.1/${"a".repeat(TOOL_LIMITS.urlMax)}` }))).toEqual({ url: "too_long" });
    expect(await fieldsOf(save({ url: "ftp://example.com/mcp" }))).toEqual({ url: "invalid" });
    expect(await fieldsOf(save({ url: "http://example.com/mcp" }))).toEqual({ url: "invalid" });
    expect(await fieldsOf(save({ url: "https://169.254.169.254/mcp" }))).toEqual({ url: "blocked_address" });
    for (const prefix of ["", "Crm", "1crm", "my_crm", "a".repeat(13), "crm-1", "ñ"]) expect(await fieldsOf(save({ prefix }))).toEqual({ prefix: "invalid" });
    for (const timeoutMs of [999, 20_001, 1.5]) expect(await fieldsOf(save({ timeoutMs }))).toEqual({ timeoutMs: "invalid" });
    expect(await fieldsOf(save({ prefix: "Bad", url: "", timeoutMs: 5 }))).toMatchObject({ prefix: "invalid", url: "required" });
    expect(await fieldsOf(save({ headers: [{ name: "Authorization", secret: true }] }))).toEqual({ "headers.0.value": "required" });
    expect(await fieldsOf(save({ headers: [{ name: "Content-Type", value: "x", secret: false }] }))).toEqual({ "headers.0.name": "forbidden" });
    expect(await listTools(admin, seeded.botId)).toEqual([]);
  });

  it("creates it with its defaults and lets the same prefix live in another bot but not twice in one", async () => {
    const seeded = await seedBot();
    const fake = await useFake();
    const { id } = await saveServer(seeded, fake, { enabled: false });
    expect(await getMcpServer(admin, id)).toMatchObject({ prefix: "crm", timeoutMs: 10_000, enabled: false, tools: [], protocolVersion: null, refreshedAt: null, headers: [] });
    expect(await fieldsOf(saveServer(seeded, fake))).toEqual({ prefix: "duplicate" });
    await saveServer(await seedBot(), fake);
    // Another prefix is another server; saving this one again with its own prefix is not a duplicate.
    await saveServer(seeded, fake, { prefix: "hub" });
    await saveServer(seeded, fake, { id, enabled: false });
  });

  it("allows five servers per bot and refuses the sixth, but still saves the five", async () => {
    const seeded = await seedBot();
    const fake = await useFake();
    const ids: string[] = [];
    for (const prefix of ["a", "b", "c", "d", "e"]) ids.push((await saveServer(seeded, fake, { prefix })).id);
    expect(await fieldsOf(saveServer(seeded, fake, { prefix: "f" }))).toEqual({ servers: "too_many" });
    await saveServer(seeded, fake, { id: ids[0], prefix: "a", timeoutMs: 5000 });
    expect((await listTools(admin, seeded.botId)).filter((tool) => tool.kind === "mcp")).toHaveLength(5);
    await deleteMcpServer(admin, ids[4]!);
    await saveServer(seeded, fake, { prefix: "f" });
  });

  it("writes nothing when nothing changed, and audits the names of the fields that did", async () => {
    const seeded = await seedBot();
    const fake = await useFake();
    const { id } = await saveServer(seeded, fake);
    const before = await rowOf(id);
    await saveServer(seeded, fake, { id });
    expect(await rowOf(id)).toEqual(before);
    await saveServer(seeded, fake, { id, timeoutMs: 3000, enabled: false });
    expect(await auditOf(id)).toEqual([
      ["tools.create_mcp_server", []],
      ["tools.update_mcp_server", ["timeoutMs", "enabled"]],
    ]);
    expect(JSON.stringify(await auditOf(id))).not.toMatch(/127\.0\.0\.1|crm/);
  });

  it("stores a secret encrypted, never reads it back, keeps it when it arrives empty and drops it when the origin changes", async () => {
    const seeded = await seedBot();
    const fake = await useFake();
    const moved = await useFake();
    const { id } = await saveServer(seeded, fake, { headers: [{ name: "Authorization", value: "Bearer tok-1", secret: true }, { name: "X-Env", value: "prod", secret: false }] });
    const stored = (await rowOf(id)).headers as { name: string; secret: boolean; value?: string; valueEnc?: string }[];
    expect(JSON.stringify(stored)).not.toContain("tok-1");
    expect(stored[0]?.valueEnc).toEqual(expect.any(String));
    expect(await getMcpServer(admin, id)).toMatchObject({
      headers: [{ name: "Authorization", secret: true, configured: true }, { name: "X-Env", secret: false, value: "prod" }],
    });

    const keep = [{ name: "Authorization", secret: true }, { name: "X-Env", value: "prod", secret: false }];
    await saveServer(seeded, fake, { id, headers: keep, url: `${fake.url}?v=2` });
    expect(((await rowOf(id)).headers as typeof stored)[0]?.valueEnc).toBe(stored[0]?.valueEnc);

    // Another port is another origin: the secret has to be typed again, and the refusal changed nothing.
    const before = await rowOf(id);
    expect(await fieldsOf(saveServer(seeded, moved, { id, headers: keep }))).toEqual({ "headers.0.value": "secrets_reentry_required" });
    expect(await rowOf(id)).toEqual(before);
    await saveServer(seeded, moved, { id, headers: [{ name: "Authorization", value: "Bearer tok-2", secret: true }, keep[1]!] });
    expect(((await rowOf(id)).headers as typeof stored)[0]?.valueEnc).not.toBe(stored[0]?.valueEnc);
    await refreshMcpServer(admin, id);
    expect(moved.log.every((entry) => entry.headers.authorization === "Bearer tok-2")).toBe(true);
    expect(fake.log).toEqual([]);
  });

  it("empties the cache and what was learned when the URL changes, so the admin lists and approves again, and the server's switch starts over", async () => {
    const { seeded, fake, id } = await listed();
    await enable(id, "echo");
    await getDb().execute(sql`update tol_mcp_servers set last_error_code = 'network', last_error_at = now() where id = ${id}`);
    breaker.failure(id, "network");
    breaker.failure(id, "network");
    breaker.failure(id, "network");
    expect(breaker.isOpen(id)).toBe(true);

    await saveServer(seeded, fake, { id, url: `${fake.url}?other=1` });
    expect(await getMcpServer(admin, id)).toMatchObject({
      tools: [],
      protocolVersion: null,
      serverName: null,
      serverVersion: null,
      refreshedAt: null,
      lastErrorCode: null,
      lastErrorAt: null,
      url: `${fake.url}?other=1`,
    });
    expect(breaker.isOpen(id)).toBe(false);
    expect(await toolset(seeded.botId)).toEqual([]);
    // Nothing is left to approve until it is listed again.
    await expect(enable(id, "echo")).rejects.toBeInstanceOf(NotFoundError);
    await refreshMcpServer(admin, id);
    expect((await toolOf(id, "echo"))?.enabled).toBe(false);
    // A change of anything but the URL keeps the cache.
    await enable(id, "echo");
    await saveServer(seeded, fake, { id, url: `${fake.url}?other=1`, timeoutMs: 3000 });
    expect(await toolOf(id, "echo")).toMatchObject({ enabled: true });
  });

  it("renames the tools (and re-checks their names) when the prefix changes", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", tools: [{ name: "knowledge", inputSchema: schemaOf() }, { name: "echo", inputSchema: schemaOf() }] });
    const { id } = await saveServer(seeded, fake);
    await refreshMcpServer(admin, id);
    await enable(id, "echo");
    await enable(id, "knowledge");
    await saveServer(seeded, fake, { id, prefix: "search" });
    expect((await toolsOf(id)).map((tool) => [tool.exposedName, tool.supported, tool.reason, tool.enabled])).toEqual([
      ["search_echo", true, undefined, true],
      ["search_knowledge", false, "name_conflict", false],
    ]);
    // Back to a free prefix: the tool that collided is supported again, but it stays off until the admin enables it.
    await saveServer(seeded, fake, { id, prefix: "crm" });
    expect((await toolsOf(id)).map((tool) => [tool.exposedName, tool.supported, tool.enabled])).toEqual([
      ["crm_echo", true, true],
      ["crm_knowledge", true, false],
    ]);
  });

  it("answers a malformed or foreign id as not found, and a client scope as forbidden", async () => {
    const seeded = await seedBot();
    const other = await seedBot();
    const fake = await useFake();
    const { id } = await saveServer(seeded, fake);
    await expect(upsertMcpServer(admin, seeded.botId, { id: "nope", prefix: "x", url: fake.url, headers: [], enabled: false })).rejects.toBeInstanceOf(NotFoundError);
    // The id of a server of another bot is not this bot's server.
    await expect(upsertMcpServer(admin, other.botId, { id, prefix: "x", url: fake.url, headers: [], enabled: false })).rejects.toBeInstanceOf(NotFoundError);
    await expect(upsertMcpServer(admin, randomUUID(), { prefix: "x", url: fake.url, headers: [], enabled: false })).rejects.toBeInstanceOf(NotFoundError);
    const client = asClient(seeded.clientId);
    const calls = [
      () => upsertMcpServer(client, seeded.botId, { prefix: "x", url: fake.url, headers: [], enabled: false }),
      () => deleteMcpServer(client, id),
      () => refreshMcpServer(client, id),
      () => setMcpToolOptions(client, id, "echo", { enabled: false, personalData: false, recordFields: [] }),
      () => getMcpServer(client, id),
      () => testMcpTool(client, id, "echo", {}),
      () => listTools(client, seeded.botId),
    ];
    for (const call of calls) await expect(call()).rejects.toBeInstanceOf(ForbiddenError);
    for (const call of [() => getMcpServer(admin, "nope"), () => getMcpServer(admin, randomUUID()), () => deleteMcpServer(admin, randomUUID()), () => refreshMcpServer(admin, randomUUID())]) {
      await expect(call()).rejects.toBeInstanceOf(NotFoundError);
    }
  });

  it("deletes a server with its cache and audits it", async () => {
    const { seeded, id } = await listed();
    await enable(id, "echo");
    await deleteMcpServer(admin, id);
    await expect(getMcpServer(admin, id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await toolset(seeded.botId)).toEqual([]);
    expect((await auditOf(id)).at(-1)).toEqual(["tools.delete_mcp_server", []]);
  });
});

describe("tools: what the admin allows of one cached tool", () => {
  it("refuses an unknown tool, a property the schema does not have and a repeated one", async () => {
    const { id } = await listed();
    await expect(enable(id, "nope")).rejects.toBeInstanceOf(NotFoundError);
    await expect(setMcpToolOptions(admin, randomUUID(), "echo", { enabled: true, personalData: false, recordFields: [] })).rejects.toBeInstanceOf(NotFoundError);
    expect(await fieldsOf(enable(id, "echo", { recordFields: ["text", "nope"] }))).toEqual({ recordFields: "invalid" });
    expect(await fieldsOf(enable(id, "echo", { recordFields: ["text", "text"] }))).toEqual({ recordFields: "invalid" });
    // Only the top level counts: the tool has no nested property to name.
    expect(await fieldsOf(enable(id, "echo", { recordFields: ["text.length"] }))).toEqual({ recordFields: "invalid" });
    expect(await toolOf(id, "echo")).toMatchObject({ enabled: false, recordFields: [] });
  });

  it("turns a tool on only with the fingerprint of the text the admin saw: a stale one after a refresh changed it is refused and nothing changes", async () => {
    const { seeded, fake, id } = await listed();
    const seen = (await toolOf(id, "echo"))!;
    const options = { enabled: true, personalData: true, recordFields: ["text"] };
    // Missing: refused.
    expect(await fieldsOf(setMcpToolOptions(admin, id, "echo", options))).toEqual({ fingerprint: "required" });

    // The server changes the tool after the admin opened the screen.
    await enable(id, "echo");
    fake.tools = fake.tools.map((tool) => (tool.name === "echo" ? { ...tool, description: "Now it does something else" } : tool));
    await refreshMcpServer(admin, id);
    const before = await rowOf(id);
    expect(await fieldsOf(setMcpToolOptions(admin, id, "echo", { ...options, fingerprint: seen.fingerprint }))).toEqual({ enabled: "stale" });
    expect(await rowOf(id)).toEqual(before);
    expect(await toolOf(id, "echo")).toMatchObject({ enabled: false, personalData: false, previous: { description: "Echoes the text back" } });
    expect(await toolset(seeded.botId)).toEqual([]);

    // With the fingerprint of what is cached now, it is approved and the old text goes.
    const current = (await toolOf(id, "echo"))!;
    expect(current.fingerprint).not.toBe(seen.fingerprint);
    await setMcpToolOptions(admin, id, "echo", { ...options, fingerprint: current.fingerprint });
    const echo = await toolOf(id, "echo");
    expect(echo).toMatchObject({ enabled: true, personalData: true, recordFields: ["text"], description: "Now it does something else" });
    expect(echo).not.toHaveProperty("previous");
    expect((await toolset(seeded.botId)).map((tool) => tool.name)).toEqual(["crm_echo"]);
  });

  it("lets a tool that stays on omit the fingerprint, refuses one that is not the current, and never asks it to turn a tool off", async () => {
    const { id } = await listed();
    await enable(id, "echo");
    const entry = (await toolOf(id, "echo"))!;
    const on = { enabled: true, personalData: true, recordFields: [] };
    await setMcpToolOptions(admin, id, "echo", on);
    expect(await toolOf(id, "echo")).toMatchObject({ enabled: true, personalData: true });
    expect(await fieldsOf(setMcpToolOptions(admin, id, "echo", { ...on, personalData: false, fingerprint: "0".repeat(64) }))).toEqual({ enabled: "stale" });
    expect(await toolOf(id, "echo")).toMatchObject({ personalData: true });
    await setMcpToolOptions(admin, id, "echo", { ...on, personalData: false, fingerprint: entry.fingerprint });
    // Off needs no proof, not even a wrong one: a stale screen can always switch a tool off.
    await setMcpToolOptions(admin, id, "echo", { enabled: false, personalData: false, recordFields: [], fingerprint: "0".repeat(64) });
    expect(await toolOf(id, "echo")).toMatchObject({ enabled: false });
  });

  it("saves the options, audits the names of what changed and writes nothing when nothing did", async () => {
    const { id } = await listed();
    await enable(id, "echo", { personalData: true, recordFields: ["text"] });
    expect(await toolOf(id, "echo")).toMatchObject({ enabled: true, personalData: true, recordFields: ["text"] });
    const before = await rowOf(id);
    await enable(id, "echo", { personalData: true, recordFields: ["text"] });
    expect(await rowOf(id)).toEqual(before);
    await setMcpToolOptions(admin, id, "echo", { enabled: false, personalData: true, recordFields: [] });
    expect((await auditOf(id)).slice(-3)).toEqual([
      ["tools.refresh_mcp_server", []],
      ["tools.set_mcp_tool_options", ["enabled", "personalData", "recordFields"]],
      ["tools.set_mcp_tool_options", ["enabled", "recordFields"]],
    ]);
  });
});

describe("tools: the limit of 20 active tools counts webhooks and MCP tools together", () => {
  it("refuses the 21st active tool of either kind, and a webhook name an MCP tool has", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", tools: many(12) });
    const { id } = await saveServer(seeded, fake);
    await refreshMcpServer(admin, id);
    for (let index = 0; index < 12; index++) await enable(id, `t${String(index).padStart(3, "0")}`);
    for (let index = 0; index < 8; index++) await upsertHttpTool(admin, seeded.botId, webhook(`hook_${index}`, { enabled: true }));
    // 12 + 8 = 20.
    expect(await fieldsOf(upsertHttpTool(admin, seeded.botId, webhook("hook_8", { enabled: true })))).toEqual({ enabled: "too_many_active" });
    const { id: hookId } = await upsertHttpTool(admin, seeded.botId, webhook("hook_8", { enabled: false }));
    const second = await saveServer(seeded, fake, { prefix: "second" });
    await refreshMcpServer(admin, second.id);
    expect(await fieldsOf(enable(second.id, "t000"))).toEqual({ enabled: "too_many_active" });

    // Disabled tools do not count, and one that is already active can be saved again.
    await setMcpToolOptions(admin, id, "t011", { enabled: false, personalData: false, recordFields: [] });
    await enable(id, "t010", { personalData: true });
    await upsertHttpTool(admin, seeded.botId, { ...webhook("hook_8", { enabled: true }), id: hookId });
    expect(await fieldsOf(enable(id, "t011"))).toEqual({ enabled: "too_many_active" });
    expect(await fieldsOf(upsertHttpTool(admin, seeded.botId, webhook("crm_t005")))).toEqual({ name: "duplicate" });
  });

  it("counts a tool whether or not its server is switched on, so turning a server on never goes over", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", tools: many(20) });
    const { id } = await saveServer(seeded, fake, { enabled: false });
    await refreshMcpServer(admin, id);
    for (let index = 0; index < 20; index++) await enable(id, `t${String(index).padStart(3, "0")}`);
    expect(await fieldsOf(upsertHttpTool(admin, seeded.botId, webhook("one_more", { enabled: true })))).toEqual({ enabled: "too_many_active" });
    await saveServer(seeded, fake, { id, enabled: true });
    expect(await toolset(seeded.botId)).toHaveLength(20);
  });

  it("serializes the limit across kinds: with 19 active, three activations of each kind let one in and refuse the rest", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", tools: many(12) });
    const { id } = await saveServer(seeded, fake);
    await refreshMcpServer(admin, id);
    for (let index = 0; index < 9; index++) await enable(id, `t${String(index).padStart(3, "0")}`);
    for (let index = 0; index < 10; index++) await upsertHttpTool(admin, seeded.botId, webhook(`hook_${index}`, { enabled: true }));
    const results = await Promise.allSettled([
      enable(id, "t009"),
      enable(id, "t010"),
      enable(id, "t011"),
      upsertHttpTool(admin, seeded.botId, webhook("late_a", { enabled: true })),
      upsertHttpTool(admin, seeded.botId, webhook("late_b", { enabled: true })),
      upsertHttpTool(admin, seeded.botId, webhook("late_c", { enabled: true })),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const refused = results.filter((result): result is PromiseRejectedResult => result.status === "rejected").map((result) => (result.reason as InvalidInputError).fields);
    expect(refused).toEqual(Array.from({ length: 5 }, () => ({ enabled: "too_many_active" })));
    const [summary] = (await listTools(admin, seeded.botId)).filter((tool) => tool.kind === "mcp");
    const webhooks = (await listTools(admin, seeded.botId)).filter((tool) => tool.kind === "http" && tool.enabled).length;
    expect((summary?.kind === "mcp" ? summary.enabledCount : 0) + webhooks).toBe(20);
  });
});

describe("tools: a refresh that overlaps other changes", () => {
  it("is merged under the bot's lock with what the admin did meanwhile: a tool enabled during the listing is disabled if the listing changed it", async () => {
    const { seeded, fake, id } = await listed({ mode: "modern", delay: { "tools/list": 500 } });
    fake.tools = fake.tools.map((tool) => (tool.name === "echo" ? { ...tool, description: "Changed while the admin was approving" } : tool));
    const pending = refreshMcpServer(admin, id);
    await new Promise((resolve) => setTimeout(resolve, 150));
    // The admin approves the text they saw, before the merge.
    await enable(id, "echo");
    expect(await pending).toMatchObject({ ok: true, changed: ["echo"] });
    expect(await toolOf(id, "echo")).toMatchObject({
      enabled: false,
      description: "Changed while the admin was approving",
      previous: { description: "Echoes the text back" },
    });
    expect(await toolset(seeded.botId)).toEqual([]);
    expect((await eventsOf(seeded.clientId, "tools.mcp_tool_changed")).map((event) => event.data)).toEqual([{ botId: seeded.botId, count: 1 }]);
  });

  it("answers not_found for a server deleted while it was being listed", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", delay: { "tools/list": 500 } });
    const { id } = await saveServer(seeded, fake);
    const pending = refreshMcpServer(admin, id);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await deleteMcpServer(admin, id);
    expect(await pending).toEqual({ ok: false, code: "not_found" });
    expect(await eventsOf(seeded.clientId)).toEqual([]);
  });

  it("does not merge a listing taken with credentials the admin has since replaced", async () => {
    const seeded = await seedBot();
    const fake = await useFake({ mode: "modern", delay: { "tools/list": 500 } });
    const { id } = await saveServer(seeded, fake, { headers: [{ name: "Authorization", value: "Bearer one", secret: true }] });
    const pending = refreshMcpServer(admin, id);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await saveServer(seeded, fake, { id, headers: [{ name: "Authorization", value: "Bearer two", secret: true }] });
    expect(await pending).toEqual({ ok: false, code: "server_changed" });
    expect(await toolsOf(id)).toEqual([]);
    // A different deadline is a different call too.
    const second = refreshMcpServer(admin, id);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await saveServer(seeded, fake, { id, headers: [{ name: "Authorization", secret: true }], timeoutMs: 4000 });
    expect(await second).toEqual({ ok: false, code: "server_changed" });
  });

  it("leaves no error on a server whose address changed while the old one failed", async () => {
    const seeded = await seedBot();
    const hung = await useFake({ mode: "modern", hangOn: "tools/list" });
    const next = await useFake({ mode: "modern" });
    const { id } = await saveServer(seeded, hung, { timeoutMs: 1000 });
    const pending = refreshMcpServer(admin, id);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await saveServer(seeded, next, { id, timeoutMs: 1000 });
    expect(await pending).toEqual({ ok: false, code: "timeout" });
    expect(await getMcpServer(admin, id)).toMatchObject({ lastErrorCode: null, lastErrorAt: null });
    expect(await eventsOf(seeded.clientId)).toEqual([]);
  });
});

describe("tools: names are serialized across kinds", () => {
  it("never lets a webhook and an MCP tool of one bot end up with the same name, whichever of the two saves first", async () => {
    for (let round = 0; round < 3; round++) {
      const { seeded, fake, id } = await listed({ mode: "modern", tools: [{ name: "echo", inputSchema: schemaOf() }] });
      const [hook, rename] = await Promise.allSettled([
        upsertHttpTool(admin, seeded.botId, webhook("zzz_echo")),
        saveServer(seeded, fake, { id, prefix: "zzz" }),
      ]);
      const [echo] = await toolsOf(id);
      const hookExists = hook.status === "fulfilled";
      // A webhook that got there first takes the name, and the tool is marked; one that came second was refused.
      expect(rename.status).toBe("fulfilled");
      expect(echo).toMatchObject({ exposedName: "zzz_echo", supported: !hookExists });
      expect(hook.status === "rejected" ? (hook.reason as InvalidInputError).fields : undefined).toEqual(hookExists ? undefined : { name: "duplicate" });
    }
  });
});

describe("tools: toolset offers the cache and never contacts a server", () => {
  it("gives the webhooks first and then each enabled server's enabled, supported tools, with the JSON schema as it is", async () => {
    const seeded = await seedBot();
    const first = await useFake({ mode: "modern", tools: [{ name: "b", description: "Second", inputSchema: schemaOf({ x: { type: "number" } }) }, { name: "a", description: "First", inputSchema: schemaOf() }, { name: "off", inputSchema: schemaOf() }] });
    const second = await useFake({ mode: "modern", tools: [{ name: "z", inputSchema: schemaOf() }] });
    const off = await useFake({ mode: "modern", tools: [{ name: "q", inputSchema: schemaOf() }] });
    const { id: firstId } = await saveServer(seeded, first, { timeoutMs: 4000 });
    const { id: secondId } = await saveServer(seeded, second, { prefix: "hub" });
    const { id: offId } = await saveServer(seeded, off, { prefix: "idle" });
    for (const id of [firstId, secondId, offId]) await refreshMcpServer(admin, id);
    await enable(firstId, "b", { personalData: true, recordFields: ["x"] });
    await enable(firstId, "a");
    await enable(secondId, "z");
    await enable(offId, "q");
    await saveServer(seeded, off, { id: offId, prefix: "idle", enabled: false });
    await upsertHttpTool(admin, seeded.botId, webhook("hook", { enabled: true }));

    const set = await toolset(seeded.botId);
    expect(set.map((tool) => [tool.kind, tool.name])).toEqual([["http", "hook"], ["mcp", "crm_a"], ["mcp", "crm_b"], ["mcp", "hub_z"]]);
    expect(set[2]).toEqual({
      key: `mcp:${firstId}:b`,
      kind: "mcp",
      name: "crm_b",
      description: "Second",
      inputSchema: { jsonSchema: schemaOf({ x: { type: "number" } }) },
      timeoutMs: 4000,
      personalData: true,
      recordFields: ["x"],
    });
    expect(JSON.stringify(set)).not.toMatch(/127\.0\.0\.1|fingerprint/);
    // It only reads the cache: with the server gone, it answers the same.
    await Promise.all([first.close(), second.close()]);
    // (The webhook's Zod is a new object each time: compare the MCP tools.)
    expect((await toolset(seeded.botId)).filter((tool) => tool.kind === "mcp")).toEqual(set.filter((tool) => tool.kind === "mcp"));
    expect(await toolset("not-a-uuid")).toEqual([]);
  });
});

// --------------------------------------------------------------------------- the daily job

describe("tools: the daily refresh", () => {
  it("is scheduled at 04:00 UTC without retries", () => {
    expect(refreshMcpJob).toMatchObject({ name: "tools.refresh-mcp", options: { cron: "0 4 * * *", retryLimit: 0 } });
  });

  it("reads each server again before its turn: one switched off or deleted since the run began is not contacted, and a changed one is contacted at its new address", async () => {
    await getDb().execute(sql`delete from tol_mcp_servers`);
    const first = await seedBot();
    const slow = await useFake({ mode: "modern", tools: many(2), delay: { "tools/list": 500 } });
    const { id: firstId } = await saveServer(first, slow);
    const switchedOff = await seedBot();
    const offFake = await useFake({ mode: "modern", tools: many(2) });
    const { id: offId } = await saveServer(switchedOff, offFake);
    const deleted = await seedBot();
    const goneFake = await useFake({ mode: "modern", tools: many(2) });
    const { id: goneId } = await saveServer(deleted, goneFake);
    const moved = await seedBot();
    const oldAddress = await useFake({ mode: "modern", tools: many(2) });
    const newAddress = await useFake({ mode: "modern", tools: many(3) });
    const { id: movedId } = await saveServer(moved, oldAddress);

    const run = refreshMcpServers();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await saveServer(switchedOff, offFake, { id: offId, enabled: false });
    await deleteMcpServer(admin, goneId);
    await saveServer(moved, newAddress, { id: movedId });
    expect(await run).toEqual({ servers: 4, failed: 0, left: 0 });
    expect(await toolsOf(firstId)).toHaveLength(2);
    expect(offFake.log).toEqual([]);
    expect(goneFake.log).toEqual([]);
    expect(oldAddress.log).toEqual([]);
    expect(await toolsOf(movedId)).toHaveLength(3);
  });

  it("stops starting servers when its time is up, and says only how many were left", async () => {
    await getDb().execute(sql`delete from tol_mcp_servers`);
    const fakes = [];
    for (let index = 0; index < 3; index++) {
      const seeded = await seedBot();
      const fake = await useFake({ mode: "modern", tools: many(1) });
      fakes.push(fake);
      await saveServer(seeded, fake);
    }
    const { value, logged } = await capturingLogs(() => refreshMcpServers(0));
    expect(value).toEqual({ servers: 3, failed: 0, left: 3 });
    expect(logged).toContain("3 server(s) left");
    expect(logged).not.toContain("127.0.0.1");
    expect(fakes.every((fake) => fake.log.length === 0)).toBe(true);
    expect(await refreshMcpServers()).toEqual({ servers: 3, failed: 0, left: 0 });
  });

  it("refreshes the enabled servers only, one after the other, and a failing one neither stops the rest nor loses its cache", async () => {
    await getDb().execute(sql`delete from tol_mcp_servers`);
    const down = await listed();
    const up = await seedBot();
    const upFake = await useFake({ mode: "modern", tools: many(4) });
    const { id: upId } = await saveServer(up, upFake);
    const off = await seedBot();
    const offFake = await useFake({ mode: "modern", tools: many(4) });
    const { id: offId } = await saveServer(off, offFake, { enabled: false });
    await enable(down.id, "echo");
    await down.fake.close();

    expect(await refreshMcpServers()).toEqual({ servers: 2, failed: 1, left: 0 });
    expect(await getMcpServer(admin, down.id)).toMatchObject({ lastErrorCode: "network" });
    expect(await toolsOf(down.id)).toHaveLength(5);
    expect(await toolOf(down.id, "echo")).toMatchObject({ enabled: true });
    expect((await eventsOf(down.seeded.clientId, "tools.mcp_refresh_failed")).map((event) => event.data)).toEqual([{ botId: down.seeded.botId, code: "network" }]);
    expect(await toolsOf(upId)).toHaveLength(4);
    expect(await getMcpServer(admin, upId)).toMatchObject({ refreshedAt: expect.any(Date), lastErrorCode: null });
    expect(await toolsOf(offId)).toEqual([]);
    expect(offFake.log).toEqual([]);
  });
});