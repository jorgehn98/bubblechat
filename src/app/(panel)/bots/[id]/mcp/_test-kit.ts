// What the MCP screens' integration tests share. The tools core's own kit is internal to the core, so this is a smaller
// fake MCP server (the 2026-07-28 protocol era only) and the few helpers that go through the core's public surface.
import { once } from "node:events";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, beforeEach, vi } from "vitest";

import { getMcpServer, refreshMcpServer, setMcpToolOptions, upsertMcpServer, type HttpToolInput, type McpServerInput } from "@/cores/tools";

import { admin } from "../../../contacts/_test-kit";

export interface FakeTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

const SERVER_INFO = { name: "fake-mcp", version: "1.2.3" };

export const DEFAULT_TOOLS: FakeTool[] = [
  { name: "echo", description: "Echoes the text back", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  { name: "fail", description: "Always reports an error", inputSchema: { type: "object", properties: {} } },
  { name: "slow", description: "Never called", inputSchema: { type: "object", properties: {} } },
  { name: "huge", description: "Never called", inputSchema: { type: "object", properties: {} } },
  { name: "explode", description: "Answers a JSON-RPC error", inputSchema: { type: "object", properties: {} } },
];

function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  return new Promise((resolve) => {
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString()));
  });
}

/** A fake MCP server on 127.0.0.1 (an internal host in these tests), with the tools of `DEFAULT_TOOLS` until a test replaces them. */
export async function startFake() {
  const log: Array<{ http: string; rpc?: string }> = [];
  const state = { tools: DEFAULT_TOOLS };

  const server: Server = createServer(async (request, response) => {
    const body = await readBody(request);
    const message = body ? (JSON.parse(body) as { id?: number; method: string; params?: { name?: string; arguments?: { text?: string } } }) : undefined;
    log.push({ http: request.method ?? "", rpc: message?.method });
    if (request.method === "GET") return void response.writeHead(405).end();
    if (request.method === "DELETE") return void response.writeHead(204).end();
    if (!message) return void response.writeHead(400).end();
    if (message.id === undefined) return void response.writeHead(202).end();

    const send = (payload: object) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...payload }));
    const answer = (result: object) => send({ result: { resultType: "complete", ...result } });
    switch (message.method) {
      case "server/discover":
        return answer({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO } });
      case "tools/list":
        return answer({ tools: state.tools });
      case "tools/call":
        switch (message.params?.name) {
          case "echo":
            return answer({ content: [{ type: "text", text: `echo: ${message.params.arguments?.text}` }] });
          case "fail":
            return answer({ content: [{ type: "text", text: "the reference does not exist" }], isError: true });
          default:
            return send({ error: { code: -32603, message: "internal failure of the tool" } });
        }
      default:
        return send({ error: { code: -32601, message: "Method not found" } });
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    log,
    /** The tools the server lists now: replace them to simulate a server that changes. */
    get tools() {
      return state.tools;
    },
    set tools(next: FakeTool[]) {
      state.tools = next;
    },
    posts: () => log.filter((entry) => entry.http === "POST").map((entry) => entry.rpc),
    async close() {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

export type Fake = Awaited<ReturnType<typeof startFake>>;

const globalFetch = vi.fn<() => never>(() => {
  throw new Error("something used the global fetch");
});
const fakes: Fake[] = [];

/** The hooks of a file: the global fetch throws (a request that skipped outbound fails the test), and the fakes are closed. */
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
export async function useFake(): Promise<Fake> {
  const fake = await startFake();
  fakes.push(fake);
  return fake;
}

export const saveServer = (bot: { botId: string }, fake: Fake, over: Partial<McpServerInput> = {}) =>
  upsertMcpServer(admin, bot.botId, { prefix: "crm", url: fake.url, headers: [], enabled: true, ...over });

/** Turns a tool on as the panel does: with the fingerprint of the entry as it reads it now. */
export async function enable(serverId: string, remoteName: string) {
  const entry = (await getMcpServer(admin, serverId)).tools.find((tool) => tool.remoteName === remoteName);
  return setMcpToolOptions(admin, serverId, remoteName, { enabled: true, personalData: false, recordFields: [], fingerprint: entry?.fingerprint });
}

export const toolOf = async (serverId: string, remoteName: string) => (await getMcpServer(admin, serverId)).tools.find((tool) => tool.remoteName === remoteName);

/** A bot with a server on a fake, listed once. */
export async function listedServer(bot: { botId: string }, fake: Fake, over: Partial<McpServerInput> = {}) {
  const { id } = await saveServer(bot, fake, over);
  const result = await refreshMcpServer(admin, id);
  if (!result.ok) throw new Error(`the first listing failed: ${result.code}`);
  return id;
}

export const webhookInput = (name: string): HttpToolInput => ({
  name,
  description: "A webhook",
  url: "http://127.0.0.1:1/hook",
  method: "POST",
  headers: [],
  inputSchema: JSON.stringify({ type: "object", properties: { a: { type: "string" } } }),
  contextFields: {},
  personalData: false,
  recordFields: [],
  enabled: false,
});
