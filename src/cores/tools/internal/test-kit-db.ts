import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import type { InvalidInputError, Scope } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import { sql } from "drizzle-orm";

import { getDb } from "@/platform/db";

import type { ToolCallContext } from "./contract";
import { startFake, type Fake, type FakeOptions, type FakeTool } from "./test-kit";
import { refreshMcpServer } from "../mcp-refresh";
import { getMcpServer, setMcpToolOptions, upsertMcpServer, type McpServerInput, type McpToolOptions } from "../mcp-servers";

// What the integration tests of the MCP half of the core share: a bot to work on, the admin, the fake MCP server and
// the checks that no request leaves except through outbound.

export const admin: Scope = { kind: "admin", userId: randomUUID() };
export const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

export const tag = () => randomUUID().slice(0, 8);

export async function seedBot() {
  const clientId = (await createClient(admin, { name: `Client ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: `Bot ${tag()}`, systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  return { clientId, botId, client: asClient(clientId) };
}
export type Seeded = Awaited<ReturnType<typeof seedBot>>;

/** What a refused save answered: its field errors. */
export const fieldsOf = async (promise: Promise<unknown>) => ((await promise.catch((e: unknown) => e)) as InvalidInputError).fields;

export const context = (over: Partial<ToolCallContext> = {}): ToolCallContext => ({
  conversationId: randomUUID(),
  turnId: randomUUID(),
  toolCallId: "call_1",
  language: "es",
  appearanceId: randomUUID(),
  ...over,
});

export const eventsOf = async (clientId: string, only?: string) =>
  (await listEvents({ clientId, limit: 50, ...(only && { code: only }) })).items
    .toReversed()
    .map(({ level, code, subjectType, subjectId, data }) => ({ level, code, subjectType, subjectId, data }));

export const auditOf = async (serverId: string) =>
  (await auditFor({ type: "mcp_server", id: serverId }, { limit: 50 })).items.toReversed().map((entry) => [entry.change.action, entry.change.fields]);

/** Everything logged while `run` works, as one string. */
export async function capturingLogs<T>(run: () => Promise<T>): Promise<{ value: T; logged: string }> {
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

const globalFetch = vi.fn<() => never>(() => {
  throw new Error("something used the global fetch");
});
const fakes: Fake[] = [];

/** Registers the hooks of a file: the global fetch throws (so a request that skipped outbound fails the test), and fake servers are closed. */
export function useMcpTestHooks() {
  beforeEach(() => {
    vi.stubGlobal("fetch", globalFetch);
  });
  afterEach(async () => {
    for (const fake of fakes.splice(0)) await fake.close();
    const leaked = globalFetch.mock.calls.length;
    vi.unstubAllGlobals();
    globalFetch.mockClear();
    // Not an expect: a hook is not a test. A call here means a request escaped outbound.
    if (leaked > 0) throw new Error(`something used the global fetch ${leaked} time(s)`);
  });
}

/** A fake MCP server, closed after the test. */
export async function useFake(options: FakeOptions = { mode: "modern" }): Promise<Fake> {
  const fake = await startFake(options);
  fakes.push(fake);
  return fake;
}
// --------------------------------------------------------------------------- servers and tools

export const saveServer = (seeded: Seeded, fake: Fake, over: Partial<McpServerInput> = {}) =>
  upsertMcpServer(admin, seeded.botId, { prefix: "crm", url: fake.url, headers: [], enabled: true, ...over });

/** A bot with a server on a fake one, already listed once. */
export async function listed(options: FakeOptions = { mode: "modern" }, over: Partial<McpServerInput> = {}) {
  const seeded = await seedBot();
  const fake = await useFake(options);
  const { id } = await saveServer(seeded, fake, over);
  const result = await refreshMcpServer(admin, id);
  if (!result.ok) throw new Error(`the first refresh failed: ${result.code}`);
  return { seeded, fake, id, result, timeoutMs: over.timeoutMs };
}

/** Turns a tool on as the panel does: with the fingerprint of the entry as it reads it now. */
export const enable = async (serverId: string, remoteName: string, over: Partial<McpToolOptions> = {}) => {
  const entry = (await getMcpServer(admin, serverId)).tools.find((tool) => tool.remoteName === remoteName);
  return setMcpToolOptions(admin, serverId, remoteName, { enabled: true, personalData: false, recordFields: [], fingerprint: entry?.fingerprint, ...over });
};
export const toolsOf = async (serverId: string) => (await getMcpServer(admin, serverId)).tools;
export const toolOf = async (serverId: string, remoteName: string) => (await toolsOf(serverId)).find((tool) => tool.remoteName === remoteName);
export const rowOf = async (id: string) => [...(await getDb().execute<Record<string, unknown>>(sql`select * from tol_mcp_servers where id = ${id}`))][0] as Record<string, unknown>;

export const schemaOf = (properties: Record<string, unknown> = {}) => ({ type: "object", properties });
export const many = (count: number, over: Partial<FakeTool> = {}): FakeTool[] =>
  Array.from({ length: count }, (_, index) => ({ name: `t${String(index).padStart(3, "0")}`, description: `tool ${index}`, inputSchema: schemaOf({ text: { type: "string" } }), ...over }));

export const webhook = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  description: "A webhook",
  url: "http://127.0.0.1:1/hook",
  method: "POST" as const,
  headers: [],
  inputSchema: JSON.stringify({ type: "object", properties: { a: { type: "string" } } }),
  contextFields: {},
  personalData: false,
  recordFields: [],
  enabled: false,
  ...over,
});

