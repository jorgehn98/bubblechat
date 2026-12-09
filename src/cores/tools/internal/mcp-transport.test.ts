import { createMCPClient, MCPClientError, type MCPClient } from "@ai-sdk/mcp";
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OutboundError, outboundFetch } from "@/platform/outbound";

// Spike of T33: does the MCP client of the AI SDK work when its only way out is
// outboundFetch? A fake server on 127.0.0.1 (an internal host) speaks the two
// protocol eras. What each test finds is also what the `tools` core will rely on.
//
// How an outbound failure reaches the caller (the core classifies from this):
// - createMCPClient, listTools and, on a legacy server, callTool reject with the
//   OutboundError itself (its `code`: timeout, response_too_large, blocked_address…).
// - callTool on a modern server rejects with an MCPClientError ("Failed to process
//   server response") whose `cause` is the OutboundError. Walk the cause chain.
// - An abort through `options.signal` is an MCPClientError "Request was aborted"
//   with the signal's reason as `cause`; the SDK's own `options.timeout` is an
//   MCPClientError "Request timed out after Nms". Neither is an OutboundError.
// - The SDK has no default timeout of its own: only outboundFetch's deadline and
//   the options above bound a call.

type Mode = "modern" | "legacy";

interface Recorded {
  http: string;
  rpc?: string;
  headers: IncomingHttpHeaders;
  params?: Record<string, unknown>;
}

interface FakeOptions {
  mode: Mode;
  /** How a legacy server refuses `server/discover`: JSON-RPC error with this HTTP status. */
  discoverStatus?: 200 | 400;
  /** The server reads this JSON-RPC method and never answers it. */
  hangOn?: string;
  /** Every POST answers 302. */
  redirect?: boolean;
  /** `tools/list` carries 40 more tools, about 10 KB. */
  bigList?: boolean;
}

const SESSION = "session-1";

const TOOLS = [
  {
    name: "echo",
    description: "Echoes the text back",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" }, region: { type: "string", "x-mcp-header": "Region" } },
      required: ["text"],
    },
  },
  { name: "fail", description: "Always reports an error", inputSchema: { type: "object", properties: {} } },
  { name: "slow", description: "Never answers", inputSchema: { type: "object", properties: {} } },
];

function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  return new Promise((resolve) => {
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString()));
  });
}

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

async function startFake(options: FakeOptions) {
  const modern = options.mode === "modern";
  const log: Recorded[] = [];
  let hangClosed!: () => void;
  const slowClosed = new Promise<void>((resolve) => (hangClosed = resolve));

  const server: Server = createServer(async (req, res) => {
    const body = await readBody(req);
    const message = body ? (JSON.parse(body) as { id?: number; method: string; params?: Record<string, unknown> }) : undefined;
    log.push({ http: req.method ?? "", rpc: message?.method, headers: req.headers, params: message?.params });

    if (options.redirect) {
      res.writeHead(302, { location: "http://169.254.169.254/" });
      return void res.end();
    }
    if (req.method === "GET") return void res.writeHead(405).end();
    if (req.method === "DELETE") return void res.writeHead(204).end();
    if (!message) return void res.writeHead(400).end();
    if (message.method === options.hangOn) return;

    const answer = (result: object) => ({ jsonrpc: "2.0", id: message.id, result: modern ? { resultType: "complete", ...result } : result });
    const fail = (status: number, code: number, text: string) =>
      json(res, status, { jsonrpc: "2.0", id: message.id, error: { code, message: text } });

    if (message.method === "server/discover") {
      if (!modern) return fail(options.discoverStatus ?? 400, -32601, "Method not found");
      return json(
        res,
        200,
        answer({
          supportedVersions: ["2026-07-28"],
          capabilities: { tools: {} },
          _meta: { "io.modelcontextprotocol/serverInfo": { name: "fake-mcp", version: "1.2.3" } },
        }),
      );
    }
    if (message.method === "initialize") {
      return json(
        res,
        200,
        answer({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "fake-mcp", version: "1.2.3" } }),
        { "mcp-session-id": SESSION },
      );
    }
    if (!modern && req.headers["mcp-session-id"] !== SESSION) return fail(400, -32000, "Missing session");
    if (message.method === "notifications/initialized") return void res.writeHead(202).end();

    let result: object | undefined;
    if (message.method === "tools/list") {
      const extra = options.bigList ? Array.from({ length: 40 }, (_, i) => ({ name: `bulk${i}`, description: "d".repeat(250), inputSchema: { type: "object" } })) : [];
      result = { tools: [...TOOLS, ...extra] };
    } else if (message.method === "tools/call") {
      const args = (message.params?.arguments ?? {}) as { text?: string };
      switch (message.params?.name) {
        case "echo":
          result = { content: [{ type: "text", text: `echo: ${args.text}` }], structuredContent: { echoed: args.text } };
          break;
        case "fail":
          result = { content: [{ type: "text", text: "the reference does not exist" }], isError: true };
          break;
        case "slow":
          res.on("close", () => hangClosed());
          return;
        default:
          return fail(200, -32602, "Unknown tool");
      }
    }
    if (!result) return fail(200, -32601, "Method not found");
    if (modern) return json(res, 200, answer(result));
    // Legacy servers answer a POST with an SSE stream: one message event, then the stream ends.
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`event: message\ndata: ${JSON.stringify(answer(result))}\n\n`);
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    log,
    slowClosed,
    posts: () => log.filter((entry) => entry.http === "POST").map((entry) => entry.rpc),
    async close() {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

type Fake = Awaited<ReturnType<typeof startFake>>;

let fake: Fake | undefined;
const clients: MCPClient[] = [];
const globalFetch = vi.fn<() => never>(() => {
  throw new Error("the MCP client used the global fetch");
});
/** What the SDK asked its fetch for, and what it got back. */
let fetched: { method: string; status?: number }[] = [];

beforeEach(() => {
  vi.stubGlobal("fetch", globalFetch);
  fetched = [];
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  await fake?.close();
  fake = undefined;
  const leaked = globalFetch.mock.calls.length;
  vi.unstubAllGlobals();
  globalFetch.mockClear();
  // Not an expect: a hook is not a test. A call here means a request escaped outboundFetch.
  if (leaked > 0) throw new Error(`the MCP client used the global fetch ${leaked} time(s)`);
});

async function connect(options: FakeOptions, limits: { timeoutMs?: number; maxResponseBytes?: number } = {}) {
  fake = await startFake(options);
  return connectTo(fake.url, limits);
}

async function connectTo(url: string, { timeoutMs = 2000, maxResponseBytes = 64 * 1024 } = {}) {
  const inner = outboundFetch({ internalHosts: ["127.0.0.1"], timeoutMs, maxResponseBytes });
  const client = await createMCPClient({
    transport: {
      type: "http",
      url,
      headers: { authorization: "Bearer x" },
      redirect: "error",
      initialProtocolVersion: "2026-07-28",
      fetch: async (input, init) => {
        const entry: { method: string; status?: number } = { method: init?.method ?? "GET" };
        fetched.push(entry);
        const response = await inner(input, init);
        entry.status = response.status;
        return response;
      },
    },
  });
  clients.push(client);
  return client;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (caught: unknown) => caught,
  );
}

/** The error and every `cause` below it, outermost first. */
function chain(error: unknown): unknown[] {
  const links: unknown[] = [];
  for (let link = error; link !== undefined && links.length < 10; link = (link as { cause?: unknown }).cause) links.push(link);
  return links;
}

function outboundCode(error: unknown): string | undefined {
  return chain(error).find((link): link is OutboundError => link instanceof OutboundError)?.code;
}

const scenarios: { name: string; options: FakeOptions; version: string }[] = [
  { name: "modern 2026-07-28", options: { mode: "modern" }, version: "2026-07-28" },
  { name: "legacy 2025-11-25 (discover refused with HTTP 400)", options: { mode: "legacy", discoverStatus: 400 }, version: "2025-11-25" },
  { name: "legacy 2025-11-25 (discover refused with HTTP 200)", options: { mode: "legacy", discoverStatus: 200 }, version: "2025-11-25" },
];

describe.each(scenarios)("MCP client over outboundFetch: $name", ({ options, version }) => {
  const legacy = options.mode === "legacy";

  it("negotiates the protocol version and reports the server", async () => {
    const client = await connect(options);
    expect(client.initializeResult.protocolVersion).toBe(version);
    expect(client.serverInfo).toEqual({ name: "fake-mcp", version: "1.2.3" });
    expect(fake!.log.every((entry) => entry.headers.authorization === "Bearer x")).toBe(true);
  });

  it("advertises no client capabilities", async () => {
    const client = await connect(options);
    await client.listTools();
    const [first] = fake!.log.filter((entry) => entry.rpc === (legacy ? "initialize" : "server/discover"));
    const meta = first?.params?.["_meta"] as Record<string, unknown> | undefined;
    expect(legacy ? first?.params?.capabilities : meta?.["io.modelcontextprotocol/clientCapabilities"]).toEqual({});
  });

  it("lists the tools with their JSON schemas", async () => {
    const client = await connect(options);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["echo", "fail", "slow"]);
    expect(tools[0]).toMatchObject({
      description: "Echoes the text back",
      inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" } } },
    });
  });

  it("calls a tool and returns its content and structuredContent", async () => {
    const client = await connect(options);
    const result = await client.callTool({ name: "echo", arguments: { text: "hi", region: "eu" } });
    expect(result).toMatchObject({ content: [{ type: "text", text: "echo: hi" }], structuredContent: { echoed: "hi" } });
  });

  it("returns a tool that reports an error as a result with isError, not as a throw", async () => {
    const client = await connect(options);
    const result = await client.callTool({ name: "fail" });
    expect(result).toMatchObject({ isError: true, content: [{ type: "text", text: "the reference does not exist" }] });
  });

  it("opens no inbound stream the server could see: every GET is answered by outboundFetch", async () => {
    const client = await connect(options);
    await client.listTools();
    await client.close();
    expect(fake!.log.filter((entry) => entry.http === "GET")).toEqual([]);
  });
  it("fails a tools/list larger than the cap with response_too_large", async () => {
    const client = await connect({ ...options, bigList: true }, { maxResponseBytes: 4096 });
    const error = await rejection(client.listTools());
    expect(outboundCode(error)).toBe("response_too_large");
    // listTools goes straight to the transport: the OutboundError itself is what rejects.
    expect(error).toBeInstanceOf(OutboundError);
  });

  it("fails a tools/list the server never answers with timeout", async () => {
    const client = await connect({ ...options, hangOn: "tools/list" }, { timeoutMs: 300 });
    const error = await rejection(client.listTools());
    expect(error).toBeInstanceOf(OutboundError);
    expect((error as OutboundError).code).toBe("timeout");
  });

  it("stops a tool call when options.signal aborts: the request is destroyed and the SDK reports the reason", async () => {
    const client = await connect(options, { timeoutMs: 10_000 });
    const controller = new AbortController();
    const started = performance.now();
    const pending = rejection(client.callTool({ name: "slow", options: { signal: controller.signal } }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const reason = new Error("turn cancelled");
    controller.abort(reason);
    const error = await pending;
    expect(MCPClientError.isInstance(error)).toBe(true);
    expect((error as MCPClientError).message).toBe("Request was aborted");
    expect((error as MCPClientError).cause).toBe(reason);
    expect(performance.now() - started).toBeLessThan(2000);
    // The server sees the connection go away: the abort reached the socket.
    await fake!.slowClosed;
  });

  it("does not send a tool call when options.signal is already aborted", async () => {
    const client = await connect(options);
    const error = await rejection(client.callTool({ name: "echo", arguments: { text: "x" }, options: { signal: AbortSignal.abort() } }));
    expect(error).toBeDefined();
    expect(fake!.posts()).not.toContain("tools/call");
  });

  it("honours options.timeout of the SDK without any default of its own", async () => {
    const client = await connect(options, { timeoutMs: 10_000 });
    const error = await rejection(client.callTool({ name: "slow", options: { timeout: 200 } }));
    expect(MCPClientError.isInstance(error)).toBe(true);
    expect((error as MCPClientError).message).toBe("Request timed out after 200ms");
    await fake!.slowClosed;
  });
});

describe("MCP client over outboundFetch: the modern era", () => {
  it("makes only POSTs, with no session, and routes on headers", async () => {
    const client = await connect({ mode: "modern" });
    await client.listTools();
    await client.callTool({ name: "echo", arguments: { text: "hi", region: "eu" } });
    await client.close();
    expect(fake!.posts()).toEqual(["server/discover", "tools/list", "tools/call"]);
    expect(fetched.map((entry) => entry.method)).toEqual(["POST", "POST", "POST"]);
    expect(fake!.log.some((entry) => entry.headers["mcp-session-id"] !== undefined)).toBe(false);
    expect(fake!.log.filter((entry) => entry.http === "DELETE")).toEqual([]);
    const call = fake!.log.find((entry) => entry.rpc === "tools/call");
    // The server routes on headers: method and tool name, plus the parameter the tool schema annotates with x-mcp-header.
    expect(call?.headers).toMatchObject({ "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "echo", "mcp-param-region": "eu" });
    expect(call?.params?.["_meta"]).toMatchObject({ "io.modelcontextprotocol/protocolVersion": "2026-07-28" });
  });

  it("wraps a failure of tools/call in an MCPClientError whose cause is the OutboundError", async () => {
    const client = await connect({ mode: "modern" }, { timeoutMs: 300 });
    const error = await rejection(client.callTool({ name: "slow" }));
    // tools/call goes through the SDK's input-required loop, which wraps what it did not throw itself.
    expect(MCPClientError.isInstance(error)).toBe(true);
    expect((error as MCPClientError).message).toBe("Failed to process server response");
    expect((error as MCPClientError).cause).toBeInstanceOf(OutboundError);
    expect(outboundCode(error)).toBe("timeout");
  });
});

describe.each([400, 200] as const)("MCP client over outboundFetch: the legacy era (discover refused with HTTP %s)", (discoverStatus) => {
  const options: FakeOptions = { mode: "legacy", discoverStatus };

  it("falls back to initialize, keeps the session and ends it with a DELETE", async () => {
    const client = await connect(options);
    await client.listTools();
    await client.callTool({ name: "echo", arguments: { text: "hi", region: "eu" } });
    await client.close();
    expect(fake!.posts()).toEqual(["server/discover", "initialize", "notifications/initialized", "tools/list", "tools/call"]);
    // The session starts with initialize: discover and initialize carry none, everything after does.
    const withSession = fake!.log.filter((entry) => entry.headers["mcp-session-id"] === SESSION).map((entry) => entry.rpc ?? entry.http);
    expect(withSession).toEqual(["notifications/initialized", "tools/list", "tools/call", "DELETE"]);
    expect(fake!.log.filter((entry) => entry.http === "DELETE")).toHaveLength(1);
    expect(fetched.at(-1)).toEqual({ method: "DELETE", status: 204 });
    const call = fake!.log.find((entry) => entry.rpc === "tools/call");
    expect(call?.headers["mcp-protocol-version"]).toBe("2025-11-25");
    // Header bindings are a modern-era feature.
    expect(call?.headers["mcp-param-region"]).toBeUndefined();
  });

  it("tries the long-lived SSE GET and gets the synthetic 405 each time, without reaching the server", async () => {
    const client = await connect(options);
    await client.listTools();
    await client.close();
    // Three times with this SDK version: after falling back, after initialize, and after the 202 of notifications/initialized.
    const gets = fetched.filter((entry) => entry.method === "GET");
    expect(gets.length).toBeGreaterThan(0);
    expect(gets.every((entry) => entry.status === 405)).toBe(true);
    expect(fake!.log.filter((entry) => entry.http === "GET")).toEqual([]);
  });

  it("rejects a failed tools/call with the OutboundError itself, not wrapped", async () => {
    const client = await connect(options, { timeoutMs: 300 });
    const error = await rejection(client.callTool({ name: "slow" }));
    expect(error).toBeInstanceOf(OutboundError);
    expect((error as OutboundError).code).toBe("timeout");
  });
});
describe("MCP client over outboundFetch: failures while connecting", () => {
  it("fails with the outbound timeout when the server never answers the first request", async () => {
    fake = await startFake({ mode: "modern", hangOn: "server/discover" });
    const error = await rejection(connectTo(fake.url, { timeoutMs: 300 }));
    expect(error).toBeInstanceOf(OutboundError);
    expect((error as OutboundError).code).toBe("timeout");
  });

  it("fails with the outbound timeout when a legacy server never answers initialize", async () => {
    fake = await startFake({ mode: "legacy", hangOn: "initialize" });
    const error = await rejection(connectTo(fake.url, { timeoutMs: 300 }));
    expect(error).toBeInstanceOf(OutboundError);
    expect((error as OutboundError).code).toBe("timeout");
  });

  it("refuses a redirect whatever the transport says", async () => {
    fake = await startFake({ mode: "modern", redirect: true });
    const error = await rejection(connectTo(fake.url));
    expect(error).toBeInstanceOf(OutboundError);
    expect((error as OutboundError).code).toBe("redirect_refused");
  });

  it.each([
    ["a private address", "https://10.0.0.1/mcp", "blocked_address"],
    ["http to a host that is not internal", "http://example.com/mcp", "invalid_url"],
  ])("refuses %s before connecting", async (_, url, code) => {
    const error = await rejection(connectTo(url));
    expect(error).toBeInstanceOf(OutboundError);
    expect((error as OutboundError).code).toBe(code);
  });
});
