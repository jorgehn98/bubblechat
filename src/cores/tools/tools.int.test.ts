import { randomUUID } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { z } from "zod";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { updateSettings } from "@/cores/instance";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import {
  callTool,
  deleteHttpTool,
  getHttpTool,
  listTools,
  testHttpTool,
  toolset,
  upsertHttpTool,
  type HttpToolInput,
  type ToolCallContext,
} from ".";

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

// --------------------------------------------------------------------------- the webhook under test

interface Received {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}
const received: Received[] = [];
let answer: (res: ServerResponse) => void = (res) => void res.writeHead(200).end("ok");
const handler = (req: IncomingMessage, res: ServerResponse) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    received.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
    answer(res);
  });
};
const server = createServer(handler);
// A second origin on another port: a different host for a secret (TOL-D6).
const other = createServer(handler);
let hookUrl = "";
let otherUrl = "";
const origin = (address: AddressInfo) => `http://127.0.0.1:${address.port}`;

beforeAll(async () => {
  await runMigrations(url);
  await Promise.all([server, other].map((s) => new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve))));
  hookUrl = `${origin(server.address() as AddressInfo)}/hook`;
  otherUrl = `${origin(other.address() as AddressInfo)}/hook`;
  await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
});

afterAll(async () => {
  await updateSettings(admin, { internalHosts: null });
  for (const s of [server, other]) {
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  await closeDb();
});

const reply = (code: number, body = "", headers: Record<string, string | string[]> = {}) => (res: ServerResponse) => void res.writeHead(code, headers).end(body);
const resetServer = () => {
  received.length = 0;
  answer = reply(200, "ok");
};

// --------------------------------------------------------------------------- helpers

const tag = () => randomUUID().slice(0, 8);
const fieldsOf = async (promise: Promise<unknown>) => ((await promise.catch((e: unknown) => e)) as InvalidInputError).fields;

async function seedBot() {
  const clientId = (await createClient(admin, { name: `Client ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: `Bot ${tag()}`, systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  return { clientId, botId, client: asClient(clientId) };
}
type Seeded = Awaited<ReturnType<typeof seedBot>>;

const stockSchema = JSON.stringify({ type: "object", properties: { stock_ref: { type: "string", description: "Product reference" } }, required: ["stock_ref"] });

function input(over: Partial<HttpToolInput> = {}): HttpToolInput {
  return {
    name: `tool_${tag()}`,
    description: "Looks up the stock of a product",
    url: hookUrl,
    method: "POST",
    headers: [],
    inputSchema: stockSchema,
    contextFields: {},
    personalData: false,
    recordFields: [],
    enabled: true,
    ...over,
  };
}

const create = async (seeded: Seeded, over: Partial<HttpToolInput> = {}) => (await upsertHttpTool(admin, seeded.botId, input(over))).id;

const context = (over: Partial<ToolCallContext> = {}): ToolCallContext => ({
  conversationId: randomUUID(),
  turnId: randomUUID(),
  toolCallId: "call_1",
  language: "es",
  appearanceId: randomUUID(),
  ...over,
});
const call = (seeded: Seeded, toolId: string, callInput: unknown = { stock_ref: "AB-1" }, over: Partial<ToolCallContext> = {}, timeoutMs?: number) =>
  callTool({ botId: seeded.botId, key: `http:${toolId}`, input: callInput, context: context(over), ...(timeoutMs === undefined ? {} : { timeoutMs }) });

const rowOf = async (id: string) => [...(await getDb().execute<Record<string, unknown>>(sql`select * from tol_http_tools where id = ${id}`))][0] as Record<string, unknown>;
const auditOf = async (toolId: string) =>
  (await auditFor({ type: "tool", id: toolId }, { limit: 20 })).items.toReversed().map((entry) => [entry.change.action, entry.change.fields]);
const eventsOf = async (clientId: string) =>
  (await listEvents({ clientId, limit: 20 })).items.map(({ level, code, subjectType, subjectId, data }) => ({ level, code, subjectType, subjectId, data }));

async function capturingLogs<T>(run: () => Promise<T>): Promise<{ value: T; logged: string }> {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const value = await run();
    return { value, logged: JSON.stringify([...error.mock.calls, ...warn.mock.calls]) };
  } finally {
    error.mockRestore();
    warn.mockRestore();
  }
}

// --------------------------------------------------------------------------- tests

describe("tools: saving a webhook tool", () => {
  it("creates it off by default in the list, reads it back for the editor, and audits field names only", async () => {
    const seeded = await seedBot();
    const { id } = await upsertHttpTool(admin, seeded.botId, input({ name: "check_stock", enabled: false, contextFields: { visitor_id: "conversation_id" }, recordFields: ["stock_ref"] }));
    expect(await listTools(admin, seeded.botId)).toEqual([
      {
        kind: "http",
        id,
        name: "check_stock",
        description: "Looks up the stock of a product",
        method: "POST",
        host: new URL(hookUrl).host,
        enabled: false,
        lastErrorCode: null,
        lastErrorAt: null,
        updatedAt: expect.any(Date),
      },
    ]);
    const config = await getHttpTool(admin, id);
    expect(config).toMatchObject({
      id,
      botId: seeded.botId,
      name: "check_stock",
      url: hookUrl,
      method: "POST",
      headers: [],
      contextFields: { visitor_id: "conversation_id" },
      timeoutMs: 10_000,
      personalData: false,
      recordFields: ["stock_ref"],
      enabled: false,
      lastErrorCode: null,
    });
    expect(JSON.parse(config.inputSchema)).toEqual({
      type: "object",
      properties: { stock_ref: { type: "string", description: "Product reference", maxLength: 500 } },
      required: ["stock_ref"],
      additionalProperties: false,
    });
    expect(await auditOf(id)).toEqual([["tools.create_http_tool", []]]);
    expect(JSON.stringify(await auditOf(id))).not.toMatch(/check_stock|127\.0\.0\.1/);
  });

  it("refuses names outside the pattern, the built-in names and a repeated name, and lets another bot reuse a name", async () => {
    const seeded = await seedBot();
    const save = (name: string, id?: string) => upsertHttpTool(admin, seeded.botId, { ...input({ name }), ...(id && { id }) });
    const bad = ["Stock", "1stock", "check-stock", "a".repeat(49), "has space", "ñandú"];
    expect(await Promise.all(bad.map((name) => fieldsOf(save(name))))).toEqual(bad.map(() => ({ name: "invalid" })));
    expect(await fieldsOf(save(""))).toEqual({ name: "required" });
    await save("a".repeat(48));
    const builtIn = ["search_knowledge", "search_catalogue", "get_catalogue_item", "begin_contact", "save_contact"];
    expect(await Promise.all(builtIn.map((name) => fieldsOf(save(name))))).toEqual(builtIn.map(() => ({ name: "reserved" })));
    const { id } = await save("check_stock");
    expect(await fieldsOf(save("check_stock"))).toEqual({ name: "duplicate" });
    // Saving the tool under its own name is not a duplicate; taking another tool's name is.
    await save("check_stock", id);
    const { id: second } = await save("send_docs");
    expect(await fieldsOf(save("check_stock", second))).toEqual({ name: "duplicate" });
    await expect(upsertHttpTool(admin, (await seedBot()).botId, input({ name: "check_stock" }))).resolves.toHaveProperty("id");
  });

  it("serializes concurrent saves of one name per bot: one wins and the rest are refused as duplicates, not by the unique index", async () => {
    const seeded = await seedBot();
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => upsertHttpTool(admin, seeded.botId, input({ name: "same_name" }))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => r.reason as unknown);
    expect(refused).toHaveLength(3);
    for (const reason of refused) {
      expect(reason).toBeInstanceOf(InvalidInputError);
      expect((reason as InvalidInputError).fields).toEqual({ name: "duplicate" });
    }
    expect(await listTools(admin, seeded.botId)).toHaveLength(1);
  });

  it("validates the description, the method, the timeout, the context fields and the saved fields, reporting every field it can at once", async () => {
    const seeded = await seedBot();
    const save = (over: Partial<HttpToolInput>) => upsertHttpTool(admin, seeded.botId, input(over));
    expect(await fieldsOf(save({ description: "  " }))).toEqual({ description: "required" });
    expect(await fieldsOf(save({ description: "x".repeat(2001) }))).toEqual({ description: "too_long" });
    expect(await fieldsOf(save({ method: "DELETE" as "GET" }))).toEqual({ method: "invalid" });
    expect(await fieldsOf(save({ timeoutMs: 999 }))).toEqual({ timeoutMs: "invalid" });
    expect(await fieldsOf(save({ timeoutMs: 20_001 }))).toEqual({ timeoutMs: "invalid" });
    await save({ timeoutMs: 1000 });
    await save({ timeoutMs: 20_000 });
    expect(await fieldsOf(save({ contextFields: { a: "bot_id", b: "bot_id", c: "bot_id", d: "bot_id", e: "bot_id" } }))).toEqual({ contextFields: "too_many" });
    expect(await fieldsOf(save({ contextFields: { "bad key": "bot_id" } }))).toHaveProperty("contextFields.bad key");
    expect(await fieldsOf(save({ contextFields: { visitor: "email" as "bot_id" } }))).toHaveProperty("contextFields.visitor");
    expect(await fieldsOf(save({ contextFields: JSON.parse('{"constructor":"bot_id"}') as HttpToolInput["contextFields"] }))).toHaveProperty("contextFields.constructor");
    expect(await fieldsOf(save({ recordFields: ["nope"] }))).toEqual({ recordFields: "invalid" });
    expect(await fieldsOf(save({ recordFields: ["stock_ref", "stock_ref"] }))).toEqual({ recordFields: "invalid" });
    // A context key that is also an input property is allowed: the context wins at call time.
    await save({ contextFields: { stock_ref: "bot_id" } });
    expect(await fieldsOf(save({ name: "search_knowledge", url: "ftp://x" }))).toEqual({ name: "reserved", url: "invalid" });
  });

  it("refuses an input schema outside the subset with invalid_schema and the JSON path of the problem", async () => {
    const seeded = await seedBot();
    const save = (inputSchema: string) => upsertHttpTool(admin, seeded.botId, input({ inputSchema }));
    expect(await fieldsOf(save(JSON.stringify({ type: "object", properties: { a: { type: "string", pattern: "^a$" } } })))).toEqual({
      inputSchema: "invalid_schema",
      "inputSchema.path": "/properties/a/pattern",
    });
    expect(await fieldsOf(save("{ nope"))).toEqual({ inputSchema: "invalid_schema", "inputSchema.path": "" });
    // A schema problem hides nothing else: the record fields cannot be checked against it, the rest still is.
    expect(await fieldsOf(upsertHttpTool(admin, seeded.botId, input({ inputSchema: "{}", name: "save_contact" })))).toEqual({
      inputSchema: "invalid_schema",
      "inputSchema.path": "/type",
      name: "reserved",
    });
  });

  it("checks the URL against the SSRF policy and the instance's internal hosts", async () => {
    const seeded = await seedBot();
    const save = (urlText: string) => upsertHttpTool(admin, seeded.botId, input({ url: urlText }));
    expect(await fieldsOf(save(""))).toEqual({ url: "required" });
    expect(await fieldsOf(save("https://user:pass@hooks.example.com/x"))).toEqual({ url: "invalid" });
    await updateSettings(admin, { internalHosts: null });
    try {
      expect(await fieldsOf(save(hookUrl))).toEqual({ url: "invalid" });
      expect(await fieldsOf(save("https://127.0.0.1/hook"))).toEqual({ url: "blocked_address" });
      expect(await fieldsOf(save("https://169.254.169.254/latest"))).toEqual({ url: "blocked_address" });
    } finally {
      await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    }
    await save(hookUrl);
  });

  it("has no limit of active tools per bot: 25 enabled webhooks are saved, and each bot counts its own", async () => {
    const seeded = await seedBot();
    for (let i = 0; i < 25; i++) await create(seeded, { name: `tool_${i}` });
    await expect(create(seeded, { name: "one_more" })).resolves.toBeTypeOf("string");
    expect((await listTools(admin, seeded.botId)).filter((tool) => tool.enabled)).toHaveLength(26);
  }, 20_000);

  it("keeps secrets encrypted, never reads them back, and keeps a stored one sent without a value", async () => {
    const seeded = await seedBot();
    const secret = `secret-${randomUUID()}`;
    const id = await create(seeded, {
      headers: [
        { name: "Authorization", value: secret, secret: true },
        { name: "X-Env", value: "prod", secret: false },
      ],
    });
    const shown = await getHttpTool(admin, id);
    expect(shown.headers).toEqual([
      { name: "Authorization", secret: true, configured: true },
      { name: "X-Env", secret: false, value: "prod" },
    ]);
    const stored = (await rowOf(id)).headers as { valueEnc?: string }[];
    expect(stored[0]?.valueEnc).toMatch(/^v1:/);
    expect(JSON.stringify(stored)).not.toContain(secret);
    expect(JSON.stringify([shown, await listTools(admin, seeded.botId)])).not.toMatch(new RegExp(`${secret}|v1:`));

    // The same path on the same origin, the secret with no value (and another letter case): the ciphertext stays.
    await upsertHttpTool(admin, seeded.botId, { ...input({ name: shown.name, headers: [{ name: "authorization", secret: true }, { name: "X-Env", value: "staging", secret: false }] }), id });
    expect(((await rowOf(id)).headers as { valueEnc?: string }[])[0]?.valueEnc).toBe(stored[0]?.valueEnc);
    expect(await fieldsOf(upsertHttpTool(admin, seeded.botId, { ...input({ name: shown.name, headers: [{ name: "X-New", secret: true }] }), id }))).toEqual({
      "headers.0.value": "required",
    });
    expect(await auditOf(id)).toEqual([["tools.create_http_tool", []], ["tools.update_http_tool", ["headers"]]]);
    expect(JSON.stringify(await auditOf(id))).not.toMatch(new RegExp(`${secret}|Authorization|staging`));
  });

  it("drops the secrets when the scheme, host or port changes, asks for them again, and never sends them to the new host", async () => {
    resetServer();
    const seeded = await seedBot();
    const secret = `secret-${randomUUID()}`;
    const id = await create(seeded, { name: "moving", headers: [{ name: "Authorization", value: secret, secret: true }, { name: "X-Env", value: "prod", secret: false }] });
    const save = (over: Partial<HttpToolInput>) => upsertHttpTool(admin, seeded.botId, { ...input({ name: "moving" }), id, ...over });
    const before = (await rowOf(id)).headers;

    // Another port is another origin: the secret has to be typed again, and nothing was changed by the refusal.
    expect(await fieldsOf(save({ url: otherUrl, headers: [{ name: "Authorization", secret: true }, { name: "X-Env", value: "prod", secret: false }] }))).toEqual({
      "headers.0.value": "secrets_reentry_required",
    });
    expect((await rowOf(id)).headers).toEqual(before);
    expect((await rowOf(id)).url).toBe(hookUrl);
    // A header that is not a secret is not affected by the move; dropping the secret altogether is fine.
    await save({ url: otherUrl, headers: [{ name: "X-Env", value: "prod", secret: false }] });
    expect(await getHttpTool(admin, id)).toMatchObject({ url: otherUrl, headers: [{ name: "X-Env", secret: false, value: "prod" }] });
    // The old secret is gone for good: sending the header again without a value, even back on the old host, still asks.
    expect(await fieldsOf(save({ url: hookUrl, headers: [{ name: "Authorization", secret: true }] }))).toEqual({ "headers.0.value": "secrets_reentry_required" });
    expect(await fieldsOf(save({ url: otherUrl, headers: [{ name: "Authorization", secret: true }] }))).toEqual({ "headers.0.value": "required" });

    // A new value on the new host works and goes to the new host only.
    const fresh = `secret-${randomUUID()}`;
    await save({ url: otherUrl, headers: [{ name: "Authorization", value: fresh, secret: true }] });
    const sent: Record<string, string[]> = { hook: [], other: [] };
    for (const [key, s] of [["hook", server], ["other", other]] as const) {
      s.removeAllListeners("request");
      s.on("request", (req: IncomingMessage, res: ServerResponse) => {
        sent[key]?.push(String(req.headers.authorization));
        res.writeHead(200).end("ok");
      });
    }
    try {
      await call(seeded, id);
    } finally {
      for (const s of [server, other]) {
        s.removeAllListeners("request");
        s.on("request", handler);
      }
    }
    expect(sent).toEqual({ hook: [], other: [fresh] });
    expect(JSON.stringify(sent)).not.toContain(secret);
  });

  // A secret is tied to the origin (scheme, host, port) and not to the path (TOL-D6). The URL parser decides what an origin is.
  it.each([
    ["a new scheme", `http://127.0.0.1:{port}/hook`, `https://127.0.0.1:{port}/hook`, "discarded"],
    ["a new host", "https://hooks.example.com/hook", "https://other.example.com/hook", "discarded"],
    ["a new port", "https://hooks.example.com/hook", "https://hooks.example.com:8443/hook", "discarded"],
    ["a trailing dot on the host", "https://hooks.example.com/hook", "https://hooks.example.com./hook", "discarded"],
    ["the punycode of an IDN host", "https://bücher.example/hook", "https://xn--bcher-kva.example/hook", "kept"],
    ["an uppercase host", "https://hooks.example.com/hook", "https://HOOKS.Example.COM/hook", "kept"],
    ["the explicit default port", "https://hooks.example.com/hook", "https://hooks.example.com:443/hook", "kept"],
    ["a new path and query", "https://hooks.example.com/hook", "https://hooks.example.com/other/path?x=1", "kept"],
  ])("with %s, the stored secret is %s", async (_change, from, to, outcome) => {
    const seeded = await seedBot();
    const port = String((server.address() as AddressInfo).port);
    const id = await create(seeded, { name: "origin", url: from.replace("{port}", port), headers: [{ name: "Authorization", value: "secret-value", secret: true }] });
    const before = (await rowOf(id)).headers;
    const save = upsertHttpTool(admin, seeded.botId, { ...input({ name: "origin", url: to.replace("{port}", port), headers: [{ name: "Authorization", secret: true }] }), id });
    const result = await save.then(() => "kept", (error: unknown) => (error instanceof InvalidInputError ? error.fields : error));
    expect(result).toEqual(outcome === "kept" ? "kept" : { "headers.0.value": "secrets_reentry_required" });
    // Either way the stored secret is untouched: a discarded one is only discarded by a save that retypes it.
    expect((await rowOf(id)).headers).toEqual(before);
  });

  it("writes nothing for a save with no change, and audits only the names of what changed", async () => {
    const seeded = await seedBot();
    const base = input({ name: "audited" });
    const { id } = await upsertHttpTool(admin, seeded.botId, base);
    await upsertHttpTool(admin, seeded.botId, { ...base, id });
    const updatedAt = (await rowOf(id)).updated_at;
    await upsertHttpTool(admin, seeded.botId, { ...base, id, inputSchema: JSON.stringify(JSON.parse(stockSchema)) });
    expect((await rowOf(id)).updated_at).toEqual(updatedAt);
    await upsertHttpTool(admin, seeded.botId, { ...base, id, enabled: false, personalData: true, description: "Changed text" });
    expect(await auditOf(id)).toEqual([["tools.create_http_tool", []], ["tools.update_http_tool", ["description", "personalData", "enabled"]]]);
    expect(await getHttpTool(admin, id)).toMatchObject({ enabled: false, personalData: true, description: "Changed text" });
    expect((await rowOf(id)).updated_by).toBe(admin.userId);
  });

  it("deletes for good and audits it; a tool of another bot cannot be updated through this bot", async () => {
    const seeded = await seedBot();
    const mine = await create(seeded);
    const theirs = await create(await seedBot());
    await expect(upsertHttpTool(admin, seeded.botId, { ...input(), id: theirs })).rejects.toThrow(NotFoundError);
    await expect(upsertHttpTool(admin, seeded.botId, { ...input(), id: "not-a-uuid" })).rejects.toThrow(NotFoundError);
    await deleteHttpTool(admin, mine);
    await expect(getHttpTool(admin, mine)).rejects.toThrow(NotFoundError);
    expect(await listTools(admin, seeded.botId)).toEqual([]);
    expect(await auditOf(mine)).toEqual([["tools.create_http_tool", []], ["tools.delete_http_tool", []]]);
    await expect(deleteHttpTool(admin, mine)).rejects.toThrow(NotFoundError);
    await expect(deleteHttpTool(admin, "not-a-uuid")).rejects.toThrow(NotFoundError);
  });
});

describe("tools: scope", () => {
  it("is for the admin only: a client scope is ForbiddenError on every read and command, and unknown ids are not found", async () => {
    const seeded = await seedBot();
    const id = await create(seeded);
    const { client } = seeded;
    await expect(listTools(client, seeded.botId)).rejects.toThrow(ForbiddenError);
    await expect(getHttpTool(client, id)).rejects.toThrow(ForbiddenError);
    await expect(upsertHttpTool(client, seeded.botId, input())).rejects.toThrow(ForbiddenError);
    await expect(deleteHttpTool(client, id)).rejects.toThrow(ForbiddenError);
    await expect(testHttpTool(client, id, {})).rejects.toThrow(ForbiddenError);
    await expect(listTools(admin, randomUUID())).rejects.toThrow(NotFoundError);
    await expect(listTools(admin, "not-a-uuid")).rejects.toThrow(NotFoundError);
    await expect(upsertHttpTool(admin, randomUUID(), input())).rejects.toThrow(NotFoundError);
    await expect(getHttpTool(admin, randomUUID())).rejects.toThrow(NotFoundError);
    await expect(testHttpTool(admin, randomUUID(), {})).rejects.toThrow(NotFoundError);
    expect(await listTools(admin, seeded.botId)).toHaveLength(1);
  });
});

describe("tools: toolset", () => {
  it("offers the bot's enabled tools with a Zod and the call limits, and never a URL, a header or a secret", async () => {
    const seeded = await seedBot();
    const secret = `secret-${randomUUID()}`;
    const on = await create(seeded, { name: "on_tool", headers: [{ name: "Authorization", value: secret, secret: true }], personalData: true, recordFields: ["stock_ref"], timeoutMs: 3000 });
    await create(seeded, { name: "off_tool", enabled: false });
    await create(await seedBot(), { name: "someone_elses" });
    const set = await toolset(seeded.botId);
    expect(set).toEqual([
      {
        key: `http:${on}`,
        kind: "http",
        name: "on_tool",
        description: "Looks up the stock of a product",
        inputSchema: { zod: expect.anything() },
        personalData: true,
        recordFields: ["stock_ref"],
      },
    ]);
    const zod = (set[0] as { inputSchema: { zod: z.ZodType } }).inputSchema.zod;
    expect(zod.safeParse({ stock_ref: "x" }).success).toBe(true);
    expect(zod.safeParse({}).success).toBe(false);
    expect(z.toJSONSchema(zod)).toMatchObject({ properties: { stock_ref: { type: "string", description: "Product reference" } }, required: ["stock_ref"] });
    expect(JSON.stringify(set)).not.toMatch(new RegExp(`127\\.0\\.0\\.1|${secret}|Authorization|v1:`));
    expect(await toolset(randomUUID())).toEqual([]);
    expect(await toolset("not-a-uuid")).toEqual([]);
  });

  it("skips a row whose schema cannot be converted, logging only its ids and a code, and still offers the others", async () => {
    const seeded = await seedBot();
    const good = await create(seeded, { name: "good_tool" });
    const broken = await create(seeded, { name: "broken_tool" });
    // A row written around the commands, with a schema no converter can read.
    await getDb().execute(sql`update tol_http_tools set input_schema = '"junk"'::jsonb where id = ${broken}`);
    const { value, logged } = await capturingLogs(() => toolset(seeded.botId));
    expect(value.map((tool) => tool.key)).toEqual([`http:${good}`]);
    expect(logged).toContain(`tool=${broken} bot=${seeded.botId}`);
    expect(logged).not.toMatch(/127\.0\.0\.1|junk|hook/);
  });
});

describe("tools: callTool", () => {
  it("POSTs the input and the context as JSON, with the context winning, and the call's own headers", async () => {
    resetServer();
    const seeded = await seedBot();
    const schema = JSON.stringify({ type: "object", properties: { stock_ref: { type: "string" }, visitor_id: { type: "string" } }, required: ["stock_ref"] });
    const id = await create(seeded, {
      inputSchema: schema,
      contextFields: { visitor_id: "conversation_id", lang: "language", bot: "bot_id", brand: "appearance_id" },
      headers: [{ name: "Authorization", value: "Bearer abc", secret: true }, { name: "X-Env", value: "prod", secret: false }],
    });
    // A stored row written around the command could carry the two headers the call sets itself.
    await getDb().execute(sql`update tol_http_tools set headers = headers || '[{"name":"content-TYPE","value":"text/plain","secret":false},{"name":"Idempotency-Key","value":"fixed","secret":false},{"name":"x-bubblechat-TEST","value":"1","secret":false}]'::jsonb where id = ${id}`);
    const ctx = context({ turnId: "turn-1", toolCallId: "call-9" });
    answer = reply(200, JSON.stringify({ stock: 4 }), { "content-type": "application/json" });
    const result = await callTool({ botId: seeded.botId, key: `http:${id}`, input: { stock_ref: "AB-1", visitor_id: "from-the-model" }, context: ctx });
    expect(result).toEqual({ ok: true, data: { stock: 4 } });
    expect(received).toHaveLength(1);
    const [req] = received;
    expect(req).toMatchObject({ method: "POST", url: "/hook" });
    expect(req?.headers).toMatchObject({ "content-type": "application/json", "idempotency-key": expect.stringMatching(/^turn-1:[0-9a-f-]{36}$/), authorization: "Bearer abc", "x-env": "prod" });
    // A visitor's call is not a test, whatever a stored row says.
    expect(req?.headers["x-bubblechat-test"]).toBeUndefined();
    expect(JSON.parse(req?.body ?? "")).toEqual({
      stock_ref: "AB-1",
      visitor_id: ctx.conversationId,
      lang: "es",
      bot: seeded.botId,
      brand: ctx.appearanceId,
    });
  });

  it("gives each call its own Idempotency-Key, also when the provider repeats the call id within a turn", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded);
    const ctx = context({ turnId: "turn-1", toolCallId: "tool_0_book" });
    for (const stock_ref of ["AB-1", "AB-2"]) await callTool({ botId: seeded.botId, key: `http:${id}`, input: { stock_ref }, context: ctx });
    const keys = received.map((req) => String(req.headers["idempotency-key"]));
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    for (const key of keys) expect(key).toMatch(/^turn-1:[0-9a-f-]{36}$/);
  });

  it("marks the calls of a «Try» conversation: the test context field is true and X-BubbleChat-Test is 1; elsewhere the field is false (#11)", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded, { contextFields: { is_test: "test" } });
    await call(seeded, id, { stock_ref: "AB-1" }, { test: true });
    await call(seeded, id, { stock_ref: "AB-1" }, { test: false });
    await call(seeded, id, { stock_ref: "AB-1" });
    expect(received.map((req) => [req.headers["x-bubblechat-test"], JSON.parse(req.body).is_test])).toEqual([
      ["1", true],
      [undefined, false],
      [undefined, false],
    ]);
    const get = await create(seeded, { name: "lookup", method: "GET", contextFields: { is_test: "test" } });
    resetServer();
    await call(seeded, get, { stock_ref: "AB-1" }, { test: true });
    await call(seeded, get, { stock_ref: "AB-1" }, { test: false });
    expect(received.map((req) => [new URL(req.url, "http://x").searchParams.get("is_test"), req.headers["x-bubblechat-test"]])).toEqual([
      ["true", "1"],
      ["false", undefined],
    ]);
  });

  it("GETs with the input and the context in the query, set over the URL's own parameters in that order", async () => {
    resetServer();
    const seeded = await seedBot();
    const schema = JSON.stringify({
      type: "object",
      properties: { stock_ref: { type: "string" }, qty: { type: "integer" }, urgent: { type: "boolean" }, lang: { type: "string" }, skipped: { type: "string" } },
      required: ["stock_ref"],
    });
    const id = await create(seeded, { method: "GET", url: `${hookUrl}?key=1&stock_ref=old&lang=url`, inputSchema: schema, contextFields: { lang: "language" } });
    await call(seeded, id, { stock_ref: "AB 1&x", qty: 3, urgent: true, lang: "from-the-model" });
    const [req] = received;
    expect(req?.method).toBe("GET");
    expect(req?.body).toBe("");
    expect(req?.headers["content-type"]).toBeUndefined();
    expect(req?.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}:[0-9a-f-]{36}$/);
    const query = new URL(req?.url ?? "", "http://x").searchParams;
    expect([...query.entries()]).toEqual([["key", "1"], ["stock_ref", "AB 1&x"], ["lang", "es"], ["qty", "3"], ["urgent", "true"]]);
  });

  it("answers the JSON that parses, or else the text, from any 2xx", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded);
    answer = reply(200, "[1,2,3]");
    expect(await call(seeded, id)).toEqual({ ok: true, data: [1, 2, 3] });
    answer = reply(201, "plain text, ñ");
    expect(await call(seeded, id)).toEqual({ ok: true, data: "plain text, ñ" });
    answer = reply(204);
    expect(await call(seeded, id)).toEqual({ ok: true, data: "" });
  });

  it("answers http_<n> without the body for any other status, sets the last error, records an event with ids and codes only, and clears it on success", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded, { name: "failing" });
    answer = reply(503, "body-that-must-never-come-back secret-looking");
    const failed = await capturingLogs(() => call(seeded, id));
    expect(failed.value).toEqual({ ok: false, code: "http_503" });
    expect(JSON.stringify(failed.value)).not.toContain("body-that");
    expect(failed.logged).not.toMatch(/127\.0\.0\.1|body-that|AB-1/);
    answer = reply(404);
    expect(await call(seeded, id)).toEqual({ ok: false, code: "http_404" });
    expect(await getHttpTool(admin, id)).toMatchObject({ lastErrorCode: "http_404", lastErrorAt: expect.any(Date) });
    expect((await listTools(admin, seeded.botId))[0]).toMatchObject({ lastErrorCode: "http_404" });
    const events = await eventsOf(seeded.clientId);
    expect(events).toEqual([
      { level: "warn", code: "tools.call_failed", subjectType: "tool", subjectId: id, data: { botId: seeded.botId, code: "http_404" } },
      { level: "warn", code: "tools.call_failed", subjectType: "tool", subjectId: id, data: { botId: seeded.botId, code: "http_503" } },
    ]);
    expect(JSON.stringify(events)).not.toMatch(/127\.0\.0\.1|hook|AB-1|body-that/);

    answer = reply(200, "ok");
    expect(await call(seeded, id)).toEqual({ ok: true, data: "ok" });
    expect(await getHttpTool(admin, id)).toMatchObject({ lastErrorCode: null, lastErrorAt: null });
    // No new event for a success.
    expect(await eventsOf(seeded.clientId)).toHaveLength(2);
  });

  it("records tools.call_slow, with the duration, for a call over 5 seconds", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded);
    answer = (res) => void setTimeout(() => res.writeHead(200).end("late"), 5200);
    expect(await call(seeded, id)).toEqual({ ok: true, data: "late" });
    const slow = (await eventsOf(seeded.clientId)).filter((event) => event.code === "tools.call_slow");
    expect(slow).toEqual([{ level: "warn", code: "tools.call_slow", subjectType: "tool", subjectId: id, data: { botId: seeded.botId, durationMs: expect.any(Number) } }]);
    expect(Number(slow[0]?.data.durationMs)).toBeGreaterThanOrEqual(5000);
  }, 20_000);

  it("answers the outbound codes: timeout, a response over 64 KB, a redirect, a refused connection", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded, { timeoutMs: 1000 });
    answer = () => {};
    // The deadline is the caller's: the bot's tool timeout (BOT-D12).
    expect(await call(seeded, id, undefined, {}, 1000)).toEqual({ ok: false, code: "timeout" });
    answer = reply(200, "x".repeat(64 * 1024 + 1));
    expect(await call(seeded, id)).toEqual({ ok: false, code: "response_too_large" });
    answer = reply(200, "x".repeat(64 * 1024));
    expect(await call(seeded, id)).toMatchObject({ ok: true });
    answer = reply(302, "", { location: "http://127.0.0.1/elsewhere" });
    expect(await call(seeded, id)).toEqual({ ok: false, code: "redirect_refused" });
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const closedUrl = `${origin(closed.address() as AddressInfo)}/hook`;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const refused = await create(seeded, { url: closedUrl });
    expect(await call(seeded, refused)).toEqual({ ok: false, code: "network" });
    expect((await eventsOf(seeded.clientId)).map((event) => event.data.code)).toEqual(["network", "redirect_refused", "response_too_large", "timeout"]);
  }, 20_000);

  it("gives the minutes a 2xx reports apart from the data, and answers the same without them when they are missing, not valid or come with a failure (TOL-D24)", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded);
    answer = reply(200, "done", { "X-BubbleChat-Time-Saved": "5" });
    expect(await call(seeded, id)).toEqual({ ok: true, data: "done", timeSavedMinutes: 5 });
    for (const value of ["abc", "481", ["5", "5"]]) {
      answer = reply(200, "done", { "X-BubbleChat-Time-Saved": value });
      expect(await call(seeded, id)).toEqual({ ok: true, data: "done" });
    }
    answer = reply(500, "", { "X-BubbleChat-Time-Saved": "5" });
    expect(await call(seeded, id)).toEqual({ ok: false, code: "http_500" });
  });

  it("puts no time limit on a call for the model unless the caller gives one, whatever the tool's own timeoutMs says", async () => {
    resetServer();
    const seeded = await seedBot();
    // The tool's own 1 s is for the admin's test and refresh; the server takes longer than that to answer.
    const id = await create(seeded, { timeoutMs: 1000 });
    answer = (res) => void setTimeout(() => reply(200, JSON.stringify({ late: true }), { "content-type": "application/json" })(res), 1500);
    expect(await call(seeded, id)).toEqual({ ok: true, data: { late: true } });
    expect(await call(seeded, id, undefined, {}, 1000)).toEqual({ ok: false, code: "timeout" });
  }, 20_000);

  it("blocks localhost and private addresses unless the host is in the instance's internal list", async () => {
    resetServer();
    const seeded = await seedBot();
    const http = await create(seeded);
    const literal = await create(seeded, { url: "https://127.0.0.1:9/hook" });
    expect(await call(seeded, http)).toMatchObject({ ok: true });
    expect(await call(seeded, literal)).toMatchObject({ ok: false });
    received.length = 0;
    await updateSettings(admin, { internalHosts: null });
    try {
      expect(await call(seeded, http)).toEqual({ ok: false, code: "invalid_url" });
      expect(await call(seeded, literal)).toEqual({ ok: false, code: "blocked_address" });
      expect(received).toHaveLength(0);
    } finally {
      await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    }
  });

  it("cannot read a secret moved to another tool row or header: secret_unreadable, and no request leaves", async () => {
    resetServer();
    const seeded = await seedBot();
    const one = await create(seeded, { headers: [{ name: "X-Token", value: "token-one", secret: true }] });
    const two = await create(seeded);
    await getDb().execute(sql`update tol_http_tools set headers = (select headers from tol_http_tools where id = ${one}) where id = ${two}`);
    expect(await call(seeded, two)).toEqual({ ok: false, code: "secret_unreadable" });
    expect(received).toHaveLength(0);
  });

  it("does not run another bot's tool, a disabled one, an unknown one or a malformed key: not_found, with no request", async () => {
    resetServer();
    const mine = await seedBot();
    const theirs = await seedBot();
    const theirTool = await create(theirs);
    const disabled = await create(mine, { enabled: false });
    const enabled = await create(mine);
    expect(await call(mine, theirTool)).toEqual({ ok: false, code: "not_found" });
    expect(await call(mine, disabled)).toEqual({ ok: false, code: "not_found" });
    expect(await call(mine, randomUUID())).toEqual({ ok: false, code: "not_found" });
    const keys = ["", "http:", "http:not-a-uuid", `mcp:${enabled}`, enabled, `HTTP:${enabled}`];
    const answers = await Promise.all(keys.map((key) => callTool({ botId: mine.botId, key, input: { stock_ref: "x" }, context: context() })));
    expect(answers).toEqual(keys.map(() => ({ ok: false, code: "not_found" })));
    expect(await callTool({ botId: "not-a-uuid", key: `http:${enabled}`, input: { stock_ref: "x" }, context: context() })).toEqual({ ok: false, code: "not_found" });
    expect(received).toHaveLength(0);
    // The check is made at the call: switching the tool off after toolset offered it stops it.
    await upsertHttpTool(admin, mine.botId, { ...input({ name: (await getHttpTool(admin, enabled)).name }), id: enabled, enabled: false });
    expect(await call(mine, enabled)).toEqual({ ok: false, code: "not_found" });
    expect(received).toHaveLength(0);
  });

  it("validates the input against the saved schema and sends nothing for a bad one", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded);
    for (const [index, bad] of [{}, { stock_ref: 1 }, { stock_ref: "x", extra: true }, { stock_ref: "x".repeat(501) }, null, "text"].entries()) {
      expect(await call(seeded, id, bad), `case ${index}`).toEqual({ ok: false, code: "invalid_input" });
    }
    expect(await callTool({ botId: seeded.botId, key: `http:${id}`, input: undefined, context: context() })).toEqual({ ok: false, code: "invalid_input" });
    expect(received).toHaveLength(0);
    expect(await eventsOf(seeded.clientId)).toEqual([]);
    expect(await getHttpTool(admin, id)).toMatchObject({ lastErrorCode: null });
  });

  it("refuses a call context that is not short printable text, or a language that is not a tag, without any request", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded);
    const bad: Partial<ToolCallContext>[] = [
      { turnId: "has space" },
      { turnId: "x".repeat(129) },
      { toolCallId: "" },
      { toolCallId: "line\nbreak" },
      { conversationId: "ñ" },
      { appearanceId: "a\u0000b" },
      { language: "ES" },
      { language: "es;rm" },
      { language: "e" },
      { test: "true" as unknown as boolean },
    ];
    expect(await Promise.all(bad.map((over) => call(seeded, id, { stock_ref: "x" }, over)))).toEqual(bad.map(() => ({ ok: false, code: "invalid_input" })));
    expect(await callTool({ botId: seeded.botId, key: `http:${id}`, input: { stock_ref: "x" }, context: undefined as unknown as ToolCallContext })).toEqual({ ok: false, code: "invalid_input" });
    expect(received).toHaveLength(0);
    expect(await call(seeded, id, { stock_ref: "x" }, { language: "es-ES", turnId: "turn_1.a-b" })).toMatchObject({ ok: true });
  });

  it("cuts a call in flight when the signal aborts, and leaves neither a last error nor an event", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded, { timeoutMs: 20_000 });
    // The server takes the request and never answers it.
    answer = () => {};
    const controller = new AbortController();
    const started = performance.now();
    const pending = callTool({ botId: seeded.botId, key: `http:${id}`, input: { stock_ref: "AB-1" }, context: context(), signal: controller.signal });
    await vi.waitFor(() => expect(received).toHaveLength(1));
    controller.abort();
    expect(await pending).toEqual({ ok: false, code: "aborted" });
    expect(performance.now() - started).toBeLessThan(5000);
    expect((await rowOf(id)).last_error_code).toBeNull();
    expect(await eventsOf(seeded.clientId)).toEqual([]);
  });

  it("never throws: an aborted signal and a failing store answer a code", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded);
    const controller = new AbortController();
    controller.abort();
    expect(await callTool({ botId: seeded.botId, key: `http:${id}`, input: { stock_ref: "x" }, context: context(), signal: controller.signal })).toEqual({ ok: false, code: "aborted" });
    expect(received).toHaveLength(0);
    // A row written around the command, with a schema no converter can read.
    await getDb().execute(sql`update tol_http_tools set input_schema = '"junk"'::jsonb where id = ${id}`);
    const broken = await capturingLogs(() => callTool({ botId: seeded.botId, key: `http:${id}`, input: {}, context: context() }));
    expect(broken.value).toEqual({ ok: false, code: "internal" });
    expect(broken.logged).toContain(`tool=${id} bot=${seeded.botId}`);
    expect(broken.logged).not.toMatch(/127\.0\.0\.1/);
    // What a caller sends as ids is never printed unless it is a uuid.
    const odd = await capturingLogs(() => callTool({ botId: seeded.botId, key: `http:${id}`, input: {}, context: { ...context(), language: "es" } }));
    expect(odd.logged).not.toContain("http:");
  });
});

describe("tools: testHttpTool", () => {
  it("calls for real even when the tool is off, with placeholder context, and answers the status, the duration and a preview", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded, { enabled: false, contextFields: { visitor_id: "conversation_id", lang: "language", bot: "bot_id", is_test: "test" }, headers: [{ name: "X-Token", value: "t0k3n", secret: true }] });
    answer = reply(200, JSON.stringify({ stock: 7 }));
    const result = await testHttpTool(admin, id, { stock_ref: "AB-1" });
    expect(result).toEqual({ ok: true, status: 200, timeSaved: "absent", durationMs: expect.any(Number), preview: '{"stock":7}' });
    const [req] = received;
    expect(req?.headers["idempotency-key"]).toMatch(/^test:[0-9a-f-]{36}$/);
    expect(req?.headers["x-token"]).toBe("t0k3n");
    expect(req?.headers["x-bubblechat-test"]).toBe("1");
    expect(JSON.parse(req?.body ?? "")).toEqual({
      stock_ref: "AB-1",
      visitor_id: "00000000-0000-0000-0000-000000000000",
      lang: "en",
      bot: seeded.botId,
      is_test: true,
    });
    expect(await auditOf(id)).toEqual([["tools.create_http_tool", []], ["tools.test_http_tool", []]]);
    // At most 4 context fields: the appearance's placeholder is checked on a tool of its own.
    const brand = await create(seeded, { name: "brand_check", contextFields: { brand: "appearance_id" } });
    resetServer();
    await testHttpTool(admin, brand, { stock_ref: "AB-1" });
    expect(JSON.parse(received[0]?.body ?? "")).toMatchObject({ brand: "00000000-0000-0000-0000-000000000000" });
    expect(JSON.stringify(await auditOf(id))).not.toMatch(/AB-1|127\.0\.0\.1|t0k3n/);
  });

  it("tells the minutes the response reported from a value that is not valid (TOL-D24)", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded);
    answer = reply(200, "ok", { "X-BubbleChat-Time-Saved": "5" });
    expect(await testHttpTool(admin, id, { stock_ref: "x" })).toMatchObject({ ok: true, timeSaved: 5 });
    answer = reply(200, "ok", { "X-BubbleChat-Time-Saved": "abc" });
    expect(await testHttpTool(admin, id, { stock_ref: "x" })).toMatchObject({ ok: true, timeSaved: "invalid" });
  });

  it("shows the body of an error status and the code of a failure, and touches neither the last error nor the events", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded, { timeoutMs: 1000 });
    answer = reply(500, "upstream said no");
    expect(await testHttpTool(admin, id, { stock_ref: "x" })).toEqual({ ok: false, code: "http_500", status: 500, durationMs: expect.any(Number), preview: "upstream said no" });
    answer = () => {};
    expect(await testHttpTool(admin, id, { stock_ref: "x" })).toEqual({ ok: false, code: "timeout", durationMs: expect.any(Number) });
    expect(await getHttpTool(admin, id)).toMatchObject({ lastErrorCode: null, lastErrorAt: null });
    expect(await eventsOf(seeded.clientId)).toEqual([]);
  });

  it("cuts the preview at 4 KB on a character boundary", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded);
    // 2-byte characters: 4,096 bytes is a whole number of them, so shift the cut by one byte with a prefix.
    answer = reply(200, `a${"é".repeat(3000)}`);
    const result = await testHttpTool(admin, id, { stock_ref: "x" });
    const preview = (result as { preview: string }).preview;
    expect(preview).not.toContain("\uFFFD");
    expect(preview.startsWith("aé")).toBe(true);
    expect(Buffer.byteLength(preview)).toBe(4095);
    answer = reply(200, "é".repeat(3000));
    expect(Buffer.byteLength(((await testHttpTool(admin, id, { stock_ref: "x" })) as { preview: string }).preview)).toBe(4096);
  });

  it("does not audit a test that sent nothing: a secret that cannot be read, or an address that is refused", async () => {
    resetServer();
    const seeded = await seedBot();
    const one = await create(seeded, { headers: [{ name: "X-Token", value: "token-one", secret: true }] });
    const two = await create(seeded);
    await getDb().execute(sql`update tol_http_tools set headers = (select headers from tol_http_tools where id = ${one}) where id = ${two}`);
    expect(await testHttpTool(admin, two, { stock_ref: "x" })).toMatchObject({ ok: false, code: "secret_unreadable" });
    const literal = await create(seeded, { name: "literal", url: "https://127.0.0.1:9/hook" });
    await updateSettings(admin, { internalHosts: null });
    try {
      expect(await testHttpTool(admin, literal, { stock_ref: "x" })).toMatchObject({ ok: false, code: "blocked_address" });
    } finally {
      await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    }
    expect(received).toHaveLength(0);
    expect(await auditOf(two)).toEqual([["tools.create_http_tool", []]]);
    expect(await auditOf(literal)).toEqual([["tools.create_http_tool", []]]);
  });

  it("sends nothing for an input that does not fit the schema and says which fields", async () => {
    resetServer();
    const seeded = await seedBot();
    const id = await create(seeded);
    expect(await testHttpTool(admin, id, {})).toEqual({ ok: false, code: "invalid_input", durationMs: 0, issues: { stock_ref: "required" } });
    expect(await testHttpTool(admin, id, { stock_ref: 3, extra: 1 })).toMatchObject({ ok: false, code: "invalid_input", issues: { stock_ref: "invalid_type", extra: "unknown" } });
    expect(received).toHaveLength(0);
    expect(await auditOf(id)).toEqual([["tools.create_http_tool", []]]);
  });
});
