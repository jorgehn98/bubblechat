import { randomBytes, randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { bootstrapAdmin, createMcpToken, revokeMcpToken } from "@/cores/access";
import { createAppearance } from "@/cores/appearances";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { appendAssistantMessage, appendVisitorMessage, openSession, recordToolCall } from "@/cores/conversations";
import { captureLead, defineForm, setWebhook } from "@/cores/leads";
import { setBotSpendCap } from "@/cores/models";
import { closeDb, createDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { record as recordEvent } from "@/platform/events";

import { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } from "./route";

const ENDPOINT = "http://localhost:3000/api/mcp";
const MODERN = "2026-07-28";
const LEGACY = "2025-11-25";
const TOOLS = ["get_conversation", "get_metrics", "get_spend", "list_bots", "list_clients", "list_conversations", "list_events", "list_leads"];

/** Unique strings written into every field that holds a visitor's words, and into what never leaves. */
const marker = (name: string) => `mk-${name}-${randomUUID().slice(0, 8)}`;
const visitor = {
  question: marker("question"),
  answer: marker("answer"),
  toolInput: marker("toolinput"),
  email: `${marker("email")}@example.test`,
  leadName: marker("leadname"),
  summaryEs: marker("summaryes"),
  summaryEn: marker("summaryen"),
  topic: marker("topic"),
  unanswered: marker("unanswered"),
};
const secret = {
  prompt: marker("prompt"),
  webhook: marker("webhook"),
  header: marker("header"),
  domain: `${marker("domain")}.example`,
  // Names others wrote that reach an event's data: the model's (steered by a visitor) and a third party's.
  toolName: marker("toolname"),
  toolKey: marker("toolkey"),
};

let admin: Scope;
const seeded = { clientId: "", botId: "", appearanceId: "", conversationId: "", leadId: "" };
const month = new Date().toISOString().slice(0, 7);
const today = new Date().toISOString().slice(0, 10);

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await getDb().execute<T>(query))];

async function seedBot(name: string, systemPrompt = "Help.") {
  const botId = (await createBot(admin, { clientId: seeded.clientId, name, systemPrompt, model: "openai/gpt-x", fallbackModels: [] })).id;
  const { id: appearanceId } = await createAppearance(admin, botId, {
    name: `${name} web`,
    domains: [secret.domain],
    accent: "#5b5bd6",
    theme: "auto",
    position: "right",
  });
  return { botId, appearanceId };
}

async function seedConversation(texts: { question: string; answer: string }) {
  const { conversationId } = await openSession({ clientId: seeded.clientId, botId: seeded.botId, appearanceId: seeded.appearanceId, language: "es" });
  await appendVisitorMessage({ conversationId, text: texts.question });
  await appendAssistantMessage({ conversationId, text: texts.answer, complete: true });
  return conversationId;
}

// A database of this file's own: its tools read the whole instance, so what other files left in the run's database
// would change the answers, and what this one seeds would change theirs.
const server = createDb(inject("testDatabaseUrl"), { max: 1 });
const database = `bubblechat_test_mcp_${randomBytes(6).toString("hex")}`;

beforeAll(async () => {
  await server.execute(sql.raw(`create database "${database}"`));
  const url = new URL(inject("testDatabaseUrl"));
  url.pathname = `/${database}`;
  // Before anything reads the configuration, which is cached on first use.
  process.env.DATABASE_URL = url.toString();
  await runMigrations(url.toString());
  await bootstrapAdmin("admin@example.test", "admin-password-for-tests");
  const [user] = await rows<{ id: string }>(sql`select id from acc_user where role = 'admin'`);
  admin = { kind: "admin", userId: user!.id };

  seeded.clientId = (await createClient(admin, { name: `MCP ${randomUUID().slice(0, 8)}` })).id;
  Object.assign(seeded, await seedBot("Bot", secret.prompt));
  seeded.conversationId = await seedConversation(visitor);
  await getDb().execute(sql`update cnv_messages set feedback = 'positive', feedback_at = now() where conversation_id = ${seeded.conversationId} and role = 'assistant'`);
  await recordToolCall({
    conversationId: seeded.conversationId,
    turnId: randomUUID(),
    name: "search_catalogue",
    status: "ok",
    durationMs: 12,
    input: { query: visitor.toolInput },
    resultCount: 3,
    timeSavedMinutes: 5,
  });
  await getDb().execute(sql`
    insert into ana_analyses (conversation_id, client_id, bot_id, appearance_id, analyzed_until, status, summary_es, summary_en,
      intent, sentiment, resolution, topics, unanswered, model)
    values (${seeded.conversationId}, ${seeded.clientId}, ${seeded.botId}, ${seeded.appearanceId}, now(), 'done',
      ${visitor.summaryEs}, ${visitor.summaryEn}, 'product_info', 'neutral', 'unresolved',
      array[${visitor.topic}]::text[], array[${visitor.unanswered}]::text[], 'openai/gpt-x')`);

  await defineForm(admin, seeded.botId, {
    enabled: true,
    fields: [
      { key: "email", type: "email", required: true, labels: { es: "Correo", en: "Email" } },
      { key: "name", type: "text", required: false, labels: { es: "Nombre", en: "Name" } },
    ],
  });
  await setWebhook(admin, seeded.botId, {
    url: `https://example.com/${secret.webhook}`,
    enabled: false,
    headers: [{ name: "X-Key", value: secret.header, secret: false }],
  });
  const captured = await captureLead({
    botId: seeded.botId,
    conversationId: seeded.conversationId,
    appearanceId: seeded.appearanceId,
    language: "es",
    fields: { email: visitor.email, name: visitor.leadName },
  });
  if (!captured.saved) throw new Error("the lead was not saved");
  const [lead] = await rows<{ id: string }>(sql`select id from led_leads where conversation_id = ${seeded.conversationId}`);
  seeded.leadId = lead!.id;

  await getDb().execute(sql`
    insert into mdl_calls (turn_id, step, client_id, bot_id, conversation_id, appearance_id, purpose, key_mode, model_requested,
      input_tokens, output_tokens, cost_usd, outcome, cost_state)
    values (${randomUUID()}, 0, ${seeded.clientId}, ${seeded.botId}, ${seeded.conversationId}, ${seeded.appearanceId}, 'chat', 'instance',
      'openai/gpt-x', 100, 40, 2.5, 'completed', 'known')`);
  await getDb().execute(sql`
    insert into mdl_spend_anomalies (bot_id, client_id, day, spent_usd, baseline_usd)
    values (${seeded.botId}, ${seeded.clientId}, ${today}, 9, 1)`);
  await setBotSpendCap(admin, { clientId: seeded.clientId, botId: seeded.botId, monthlyUsd: "1" });
  await recordEvent({ level: "warn", code: "tools.call_failed", clientId: seeded.clientId, subjectType: "bot", subjectId: seeded.botId, data: { code: "timeout" } });
  const turn = { level: "warn", clientId: seeded.clientId, subjectType: "conversation", subjectId: seeded.conversationId } as const;
  await recordEvent({ ...turn, code: "models.tool_call_rejected", data: { botId: seeded.botId, step: 1, toolName: secret.toolName } });
  await recordEvent({ ...turn, code: "agent.tool_name_conflict", data: { key: secret.toolKey } });
});

afterAll(async () => {
  await closeDb();
  await server.execute(sql.raw(`drop database if exists "${database}" with (force)`));
  await server.$client.end({ timeout: 5 });
});

// ------------------------------------------------------------------------------------------------ requests

/** A token of its own for each use, so the per-token limit of one test never reaches another. */
async function newToken(personalData = false) {
  // At most 10 may be active: the tests only need the ones they just made.
  await getDb().execute(sql`update acc_mcp_tokens set revoked_at = now() where id in
    (select id from acc_mcp_tokens where revoked_at is null order by created_at desc offset 5)`);
  return createMcpToken(admin, { name: "test", personalData });
}

interface Send {
  token?: string | undefined;
  headers?: Record<string, string>;
  host?: string | null;
}

function send(body: unknown, { token, headers = {}, host = "localhost:3000" }: Send = {}): Promise<Response> {
  const all = new Headers({ "content-type": "application/json", accept: "application/json, text/event-stream", ...headers });
  if (host !== null) all.set("host", host);
  if (token !== undefined) all.set("authorization", `Bearer ${token}`);
  return POST(new Request(ENDPOINT, { method: "POST", headers: all, body: typeof body === "string" ? body : JSON.stringify(body) }));
}

/** What the tests read of the tools' outputs. */
interface Output {
  items: Array<{ id: string; analysis: unknown; contact: { data: { email: string } } } & Record<string, unknown>>;
  clients: unknown[];
  anomalies: unknown[];
  anomaliesIncomplete: boolean;
  byBot: unknown[];
  conversation: object;
  messages: Array<{ role: string; text: { data: string } }>;
  toolCalls: object[];
  total: number;
  truncated: boolean;
  nextCursor: string | null;
}

interface Message {
  result?: {
    content?: Array<{ type: string; text: string }>;
    structuredContent?: Output;
    isError?: boolean;
    tools?: Array<{ name: string; annotations: unknown }>;
    supportedVersions?: string[];
  };
  error?: unknown;
}

/** The JSON-RPC message of an answer, which the 2025 leg sends as an event stream. */
async function messageOf(response: Response): Promise<Message> {
  const text = await response.text();
  if (!response.headers.get("content-type")?.startsWith("text/event-stream")) return JSON.parse(text);
  const data = text.split("\n").filter((line) => line.startsWith("data: ") && line.length > "data: ".length);
  return JSON.parse(data.at(-1)!.slice("data: ".length));
}

const legacy = (method: string, params: Record<string, unknown> = {}, options: Send = {}) =>
  send({ jsonrpc: "2.0", id: 1, method, params }, { ...options, headers: { "mcp-protocol-version": LEGACY, ...options.headers } });

function modern(method: string, params: Record<string, unknown> = {}, options: Send = {}) {
  const headers = { "mcp-protocol-version": MODERN, "mcp-method": method, ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}) };
  const envelope = {
    "io.modelcontextprotocol/protocolVersion": MODERN,
    "io.modelcontextprotocol/clientCapabilities": {},
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
  };
  return send({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: envelope } }, { ...options, headers });
}

/** Calls a tool and gives its parsed output, the raw JSON-RPC answer and whether it failed. */
async function call(token: string, name: string, args: Record<string, unknown> = {}) {
  const response = await modern("tools/call", { name, arguments: args }, { token });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { result, error } = await messageOf(response);
  expect(error).toBeUndefined();
  const text = result!.content![0]!.text;
  const isError = result!.isError === true;
  const output = JSON.parse(text) as Output & { error?: string };
  // The same JSON twice; a failure has the text only.
  expect(result!.structuredContent).toEqual(isError ? undefined : output);
  return { output, text, isError, raw: JSON.stringify(result) };
}

type Answers = Map<string, Awaited<ReturnType<typeof call>>>;

async function callEveryTool(token: string): Promise<Answers> {
  const answers: Answers = new Map();
  for (const [name, args] of Object.entries(argumentsOf())) answers.set(name, await call(token, name, args));
  return answers;
}

const failed = (answers: Answers) => [...answers].filter(([, answer]) => answer.isError).map(([name]) => name);

/** Which of the strings appear anywhere in which answers. */
const leaks = (answers: Answers, values: string[]) =>
  [...answers].flatMap(([name, { raw }]) => values.filter((value) => raw.includes(value)).map((value) => `${name}: ${value}`));

/** Every string of a value, with whether some object above it says it is untrusted. */
function strings(value: unknown, wrapped = false): Array<{ value: string; wrapped: boolean }> {
  if (typeof value === "string") return [{ value, wrapped }];
  if (typeof value !== "object" || value === null) return [];
  const inside = wrapped || (value as { untrusted?: unknown }).untrusted === true;
  return Object.values(value).flatMap((item) => strings(item, inside));
}

const argumentsOf = (): Record<string, Record<string, unknown>> => ({
  list_clients: { limit: 50 },
  list_bots: { clientId: seeded.clientId },
  get_spend: { month },
  get_metrics: { clientId: seeded.clientId },
  list_events: { clientId: seeded.clientId },
  list_conversations: { clientId: seeded.clientId },
  get_conversation: { conversationId: seeded.conversationId },
  list_leads: { botId: seeded.botId },
});

// ------------------------------------------------------------------------------------------------ the route

describe("POST /api/mcp: who gets in", () => {
  it("answers 401 to anything without a token, saying nothing else", async () => {
    const attempts = [
      () => legacy("initialize", { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: "t", version: "1" } }),
      () => legacy("tools/list"),
      () => modern("server/discover"),
      () => modern("tools/call", { name: "list_clients", arguments: {} }),
      () => send("not json"),
      () => send(""),
      () => send([{ jsonrpc: "2.0", id: 1, method: "tools/list" }]),
      () => send({}, { headers: { "content-type": "text/plain" } }),
      () => send({}, { headers: { authorization: "Basic YTpi" } }),
    ];
    for (const attempt of attempts) {
      const response = await attempt();
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("answers a malformed, unknown, revoked and expired token exactly like a missing one, and records no event", async () => {
    const revoked = await newToken();
    await revokeMcpToken(admin, revoked.id);
    const expired = await newToken();
    await getDb().execute(sql`update acc_mcp_tokens set expires_at = now() - interval '1 second' where id = ${expired.id}`);
    const before = await rows(sql`select count(*)::int as total from plt_events`);

    for (const token of ["nope", `bcmcp_${"A".repeat(43)}`, revoked.token, expired.token]) {
      const response = await legacy("tools/list", {}, { token });
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
    expect(await rows(sql`select count(*)::int as total from plt_events`)).toEqual(before);
  });

  it("refuses a foreign Origin or Host before anything else; no Origin passes", async () => {
    const { token } = await newToken();
    for (const options of [
      { token, headers: { origin: "https://evil.example" } },
      { token, headers: { origin: "null" } },
      { token, host: "evil.example" },
      { token, host: null },
      { host: "evil.example" },
    ] satisfies Send[]) {
      const response = await legacy("tools/list", {}, options);
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
    expect((await legacy("tools/list", {}, { token })).status).toBe(200);
    expect((await legacy("tools/list", {}, { token, headers: { origin: "http://localhost:3000" } })).status).toBe(200);
  });

  it("refuses a body over 64 KB before looking at the token, declared or streamed", async () => {
    const declared = await send("x".repeat(64 * 1024 + 1));
    expect(declared.status).toBe(413);
    expect(declared.headers.get("cache-control")).toBe("no-store");

    // Without Content-Length: the stream itself is bounded.
    const chunk = new TextEncoder().encode("x".repeat(16 * 1024));
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ === 100) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const streamed = await POST(new Request(ENDPOINT, { method: "POST", headers: { host: "localhost:3000" }, body, duplex: "half" } as RequestInit));
    expect(streamed.status).toBe(413);
    expect(sent).toBeLessThan(10);
  });

  it("refuses a JSON-RPC batch, which would run many calls as one request", async () => {
    const { id, token } = await newToken();
    const one = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_clients", arguments: {} } };
    const response = await send([one, { ...one, id: 2 }], { token, headers: { "mcp-protocol-version": LEGACY } });
    expect(response.status).toBe(400);
    expect(await rows(sql`select 1 as one from plt_audit_log where subject_id = ${id} and action = 'mcp.tool_called'`)).toEqual([]);
  });

  it("allows 60 requests a minute per token and says when to retry", async () => {
    const one = await newToken();
    const other = await newToken();
    for (let i = 0; i < 60; i++) expect((await modern("server/discover", {}, { token: one.token })).status).toBe(200);
    const refused = await modern("server/discover", {}, { token: one.token });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(refused.headers.get("retry-after"))).toBeLessThanOrEqual(60);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect((await modern("server/discover", {}, { token: other.token })).status).toBe(200);
  });

  it("answers 405 to every other method", async () => {
    for (const handler of [GET, DELETE, PUT, PATCH, HEAD, OPTIONS]) {
      const response = handler();
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });
});

describe("POST /api/mcp: both protocol versions", () => {
  const annotations = { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: false };

  it(`serves ${LEGACY}: initialize, tools/list and tools/call`, async () => {
    const { token } = await newToken();
    const hello = await legacy("initialize", { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: "t", version: "1" } }, { token });
    expect(hello.status).toBe(200);
    expect(hello.headers.get("cache-control")).toBe("no-store");
    expect((await messageOf(hello)).result).toMatchObject({
      protocolVersion: LEGACY,
      serverInfo: { name: "bubblechat" },
      capabilities: { tools: { listChanged: false } },
    });
    expect((await send({ jsonrpc: "2.0", method: "notifications/initialized" }, { token, headers: { "mcp-protocol-version": LEGACY } })).status).toBe(202);

    const tools = (await messageOf(await legacy("tools/list", {}, { token }))).result!.tools!;
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(TOOLS);
    for (const tool of tools) expect(tool.annotations).toEqual(annotations);

    const called = await messageOf(await legacy("tools/call", { name: "list_bots", arguments: { clientId: seeded.clientId } }, { token }));
    expect(called.result!.structuredContent!.items).toMatchObject([{ id: seeded.botId }]);
  });

  it(`serves ${MODERN}: server/discover, tools/list and tools/call`, async () => {
    const { token } = await newToken();
    const discovered = await messageOf(await modern("server/discover", {}, { token }));
    expect(discovered.result!.supportedVersions).toEqual([MODERN]);

    const tools = (await messageOf(await modern("tools/list", {}, { token }))).result!.tools!;
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(TOOLS);
    for (const tool of tools) expect(tool.annotations).toEqual(annotations);

    expect((await call(token, "list_bots", { clientId: seeded.clientId })).output.items).toMatchObject([{ id: seeded.botId }]);
  });

  it("opens no subscription stream", async () => {
    const { token } = await newToken();
    const response = await modern("subscriptions/listen", { notifications: { toolsListChanged: true } }, { token });
    expect(response.headers.get("content-type")).toMatch(/^application\/json/);
    expect((await messageOf(response)).error).toBeDefined();
  });
});

// ------------------------------------------------------------------------------------------------ the tools

describe("the eight tools", () => {
  it("give the agency's data", async () => {
    const { token } = await newToken();
    const args = argumentsOf();
    const one = async (name: string) => (await call(token, name, args[name])).output;

    const client = (await one("list_clients")).items.find((item) => item.id === seeded.clientId);
    expect(client).toMatchObject({ bots: 1, users: 0, billing: { clientId: seeded.clientId, status: "open" } });
    expect((await one("list_bots")).items).toMatchObject([
      { id: seeded.botId, publicState: "limit_reached", spendCap: "reached", appearances: [{ id: seeded.appearanceId, name: "Bot web" }], moreAppearances: false },
    ]);

    const spend = await one("get_spend");
    expect(spend.clients).toEqual(expect.arrayContaining([expect.objectContaining({ clientId: seeded.clientId })]));
    expect(spend.anomalies).toEqual(expect.arrayContaining([expect.objectContaining({ botId: seeded.botId, day: today })]));
    const ofClient = (await call(token, "get_spend", { clientId: seeded.clientId })).output;
    expect(ofClient).toMatchObject({
      month,
      client: { clientId: seeded.clientId },
      anomalies: [{ botId: seeded.botId }],
      anomaliesIncomplete: false,
    });
    expect(ofClient.byBot).toEqual([expect.objectContaining({ key: seeded.botId })]);

    // Months leave as they are taken: YYYY-MM, so one call can feed the next.
    expect(spend).toMatchObject({ month });
    expect(await one("get_metrics")).toMatchObject({ month });

    const totals = { conversations: 1, messages: 2, contacts: 1, inputTokens: 100, outputTokens: 40 };
    expect(await one("get_metrics")).toMatchObject({ totals, byBot: [{ botId: seeded.botId }], insights: { analyzed: 1, unresolved: 1 } });
    expect((await call(token, "get_metrics", { botId: seeded.botId })).output).toMatchObject({ totals, byBot: [] });
    // The saved time is beside the totals, for a client and for a bot, and without the tools it comes from.
    for (const subject of [{ clientId: seeded.clientId }, { botId: seeded.botId }]) {
      const { output } = await call(token, "get_metrics", subject);
      expect(output).toMatchObject({ timeSavedMinutes: 5, feedback: { positive: 1, negative: 0 } });
      expect(JSON.stringify(output)).not.toContain("search_catalogue");
    }

    expect((await one("list_events")).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "tools.call_failed", data: { code: "timeout" } }),
        // The event leaves, the names in its data do not.
        expect.objectContaining({ code: "models.tool_call_rejected", data: { botId: seeded.botId, step: 1 } }),
        expect.objectContaining({ code: "agent.tool_name_conflict", data: {} }),
      ]),
    );
    expect((await call(token, "list_events", { clientId: seeded.clientId, level: "error", codePrefix: "tools" })).output).toMatchObject({ items: [], total: 0, totalCapped: false });
  });

  it("without personal data, give no visitor text and no contact field", async () => {
    const { token } = await newToken();
    const answers = await callEveryTool(token);

    expect(failed(answers)).toEqual([]);
    expect(leaks(answers, [...Object.values(visitor), ...Object.values(secret)])).toEqual([]);

    const conversationKeys = ["analysis", "appearanceId", "botId", "clientId", "id", "language", "lastMessageAt", "messageCount", "startedAt", "test"];
    const listed = answers.get("list_conversations")!.output.items[0]!;
    expect(Object.keys(listed).toSorted()).toEqual(conversationKeys);
    expect(listed.analysis).toEqual({ intent: "product_info", resolution: "unresolved", sentiment: "neutral", flag: null });

    const one = answers.get("get_conversation")!.output;
    expect(Object.keys(one.conversation).toSorted()).toEqual(conversationKeys);
    expect(one).toMatchObject({ toolCallCount: 1, truncated: false });
    expect(one.messages.map((message) => Object.keys(message).toSorted())).toEqual(
      Array.from({ length: 2 }, () => ["at", "complete", "id", "length", "role"]),
    );
    expect(one.messages[0]).toMatchObject({ role: "user", length: visitor.question.length });
    expect(Object.keys(one.toolCalls[0]!).toSorted()).toEqual(["at", "code", "durationMs", "name", "resultCount", "status"]);

    const lead = answers.get("list_leads")!.output.items[0]!;
    expect(Object.keys(lead).toSorted()).toEqual(
      ["appearanceId", "attempts", "botId", "conversationId", "createdAt", "deliveredAt", "delivery", "id", "language", "lastErrorCode", "test", "updatedAt"],
    );
    expect(lead).toMatchObject({ id: seeded.leadId, delivery: "none", attempts: 0 });
  });

  it("with personal data, give visitor text only wrapped as untrusted, never the excerpts or the admin's secrets", async () => {
    const { token } = await newToken(true);
    const answers = await callEveryTool(token);

    const markers = Object.values(visitor);
    expect(failed(answers)).toEqual([]);
    expect(leaks(answers, Object.values(secret))).toEqual([]);

    const found = new Map<string, string[]>();
    const bare: string[] = [];
    for (const [name, { output }] of answers) {
      const seen = strings(output).filter((entry) => markers.some((value) => entry.value.includes(value)));
      bare.push(...seen.filter((entry) => !entry.wrapped).map((entry) => `${name}: ${entry.value}`));
      found.set(name, markers.filter((value) => seen.some((entry) => entry.value.includes(value))));
    }
    expect(bare).toEqual([]);
    expect([...answers].filter(([, { raw }]) => /"(question|answer)\\?"/.test(raw))).toEqual([]);

    const analysis = [visitor.summaryEs, visitor.summaryEn, visitor.topic, visitor.unanswered];
    const sorted = (name: string) => found.get(name)!.toSorted();
    // The list has the analysis and none of the messages: the excerpts of the first two never leave.
    expect(sorted("list_conversations")).toEqual(analysis.toSorted());
    expect(sorted("get_conversation")).toEqual([...analysis, visitor.question, visitor.answer, visitor.toolInput].toSorted());
    expect(sorted("list_leads")).toEqual([visitor.email, visitor.leadName].toSorted());
    for (const name of ["list_clients", "list_bots", "get_spend", "get_metrics", "list_events"]) expect(found.get(name)).toEqual([]);

    expect(answers.get("list_leads")!.output.items[0]!.contact).toEqual({
      source: "lead",
      untrusted: true,
      data: { email: visitor.email, data: { email: visitor.email, name: visitor.leadName } },
    });
  });

  it("record one audit entry per call, with the tool's name and nothing of what was asked or answered", async () => {
    const { id, token } = await newToken(true);
    for (const [name, args] of Object.entries(argumentsOf())) await call(token, name, args);
    await call(token, "get_conversation", { conversationId: randomUUID() });

    const entries = await rows<{ actor_type: string; actor_id: string; subject_type: string; client_id: string | null; action: string; fields: string[] }>(
      sql`select actor_type, actor_id, subject_type, client_id, action, fields from plt_audit_log
        where subject_id = ${id} and action = 'mcp.tool_called' order by id`,
    );
    expect(entries.map((entry) => entry.fields)).toEqual([...Object.keys(argumentsOf()), "get_conversation"].map((name) => [name]));
    for (const entry of entries) {
      expect(entry).toMatchObject({ actor_type: "admin", actor_id: admin.userId, subject_type: "mcp_token", client_id: null });
    }
  });

  it("answer a failure with a code only, and log neither the token nor the arguments", async () => {
    const { token } = await newToken();
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    try {
      expect(await call(token, "get_conversation", { conversationId: randomUUID() })).toMatchObject({ isError: true, output: { error: "not_found" } });
      expect(await call(token, "list_leads", { cursor: "zzz" })).toMatchObject({ isError: true, output: { error: "invalid_cursor" } });
      expect(await call(token, "get_spend", { month: "2001-01" })).toMatchObject({
        isError: true,
        output: { error: "invalid_input", fields: { month: "out_of_window" } },
      });
      for (const [name, args] of [
        ["list_leads", { limit: 51 }],
        ["list_leads", { q: "someone@example.test" }],
        ["get_metrics", {}],
        ["get_metrics", { clientId: seeded.clientId, botId: seeded.botId }],
      ] as const) {
        const { result } = await messageOf(await legacy("tools/call", { name, arguments: args }, { token }));
        expect({ args, isError: result?.isError }).toEqual({ args, isError: true });
      }
      expect(logs.flatMap((spy) => spy.mock.calls)).toEqual([]);
    } finally {
      for (const spy of logs) spy.mockRestore();
    }
  });
});

describe("output over 64 KB", () => {
  it("reads a shorter page that fits, says so and goes on from the core's cursor", async () => {
    const { botId, appearanceId } = await seedBot("Big");
    for (let i = 0; i < 40; i++) {
      const email = `big${i}@example.test`;
      await getDb().execute(sql`
        insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, delivery)
        values (${botId}, ${seeded.clientId}, ${randomUUID()}, ${appearanceId}, 'es',
          ${JSON.stringify({ email, name: "ñ".repeat(2000) })}::jsonb, ${email}, 'none')`);
    }
    const { token } = await newToken(true);
    const emails: string[] = [];
    let cursor: string | undefined;
    const truncated: boolean[] = [];
    do {
      const { output, text } = await call(token, "list_leads", { botId, limit: 50, ...(cursor ? { cursor } : {}) });
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(64 * 1024);
      expect(output.total).toBe(40);
      truncated.push(output.truncated);
      emails.push(...output.items.map((item) => item.contact.data.email));
      cursor = output.nextCursor ?? undefined;
    } while (cursor && truncated.length < 10);
    expect(truncated[0]).toBe(true);
    expect(truncated.length).toBeGreaterThan(1);
    expect(new Set(emails).size).toBe(40);
    expect(emails).toHaveLength(40);
  });

  it("keeps the newest messages of a long transcript, whole", async () => {
    const conversationId = await seedConversation({ question: "first", answer: "x".repeat(20_000) });
    for (let i = 0; i < 5; i++) await appendAssistantMessage({ conversationId, text: `${i}`.repeat(20_000), complete: true });
    const { token } = await newToken(true);
    const { output, text } = await call(token, "get_conversation", { conversationId });
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(64 * 1024);
    expect(output.truncated).toBe(true);
    expect(output.messages.map((message) => message.text.data)).toEqual([2, 3, 4].map((i) => `${i}`.repeat(20_000)));
  });
});

/** What a tool says of arguments it refuses, before it runs. */
async function refusal(token: string, name: string, args: Record<string, unknown>): Promise<string> {
  const { result } = await messageOf(await legacy("tools/call", { name, arguments: args }, { token }));
  return result?.isError ? result.content![0]!.text : "not refused";
}

describe("the bounds of the reads", () => {
  it("list_events takes from included and to excluded; a date is its first instant", async () => {
    const clientId = randomUUID();
    for (const at of ["2026-03-09T23:59:59Z", "2026-03-10T00:00:00Z"]) {
      await getDb().execute(sql`insert into plt_events (at, level, code, client_id) values (${at}, 'info', 'tools.call_slow', ${clientId})`);
    }
    const { token } = await newToken();
    const times = async (bounds: Record<string, string>) =>
      (await call(token, "list_events", { clientId, ...bounds })).output.items.map((event) => event.at);
    for (const bound of ["2026-03-10T00:00:00Z", "2026-03-10"]) {
      expect(await times({ from: bound })).toEqual(["2026-03-10T00:00:00.000Z"]);
      expect(await times({ to: bound })).toEqual(["2026-03-09T23:59:59.000Z"]);
    }
  });

  it("refuse a year outside 1970 to 2999 as invalid arguments", async () => {
    const { token } = await newToken();
    for (const name of ["list_events", "list_leads"]) {
      for (const args of [{ from: "0000-01-01" }, { to: "1969-12-31" }, { from: "3000-01-01T00:00:00Z" }]) {
        expect(await refusal(token, name, args)).toContain("Year out of range");
      }
      expect((await call(token, name, { from: "1970-01-01", to: "2999-12-31" })).isError).toBe(false);
    }
  });

  it("list_bots names 20 appearances of a bot and says there are more", async () => {
    const { botId } = await seedBot("Many");
    const add = (index: number) =>
      createAppearance(admin, botId, { name: `Site ${index}`, domains: ["many.example"], accent: "#5b5bd6", theme: "auto", position: "right" });
    for (let i = 1; i < 20; i++) await add(i);
    const { token } = await newToken();
    const many = async () => (await call(token, "list_bots", { search: "Many" })).output.items[0]!;
    expect(await many()).toMatchObject({ moreAppearances: false });
    await add(20);
    const bot = await many();
    expect(bot.moreAppearances).toBe(true);
    expect(bot.appearances).toHaveLength(20);
  });

  it("get_spend says the anomalies may be incomplete when the core returned all it can", async () => {
    const { token } = await newToken();
    // Newer than the seeded one, so they push it out of the core's 200.
    await getDb().execute(sql`
      insert into mdl_spend_anomalies (bot_id, client_id, day, spent_usd, baseline_usd, updated_at)
      select 'other-' || n, ${randomUUID()}, ${today}, 9, 1, now() + interval '1 minute' from generate_series(1, 200) n`);
    try {
      const { output } = await call(token, "get_spend", { clientId: seeded.clientId });
      expect(output).toMatchObject({ anomalies: [], anomaliesIncomplete: true });
    } finally {
      await getDb().execute(sql`delete from mdl_spend_anomalies where bot_id like 'other-%'`);
    }
  });
});
