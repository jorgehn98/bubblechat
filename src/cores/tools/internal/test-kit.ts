import { once } from "node:events";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { OutboundError } from "@/platform/outbound";

// A fake MCP server on 127.0.0.1 (an internal host in the tests) that speaks the two protocol eras, and the helpers the
// MCP tests share: the spike of the client over outboundFetch and the integration tests of the core.

export type Mode = "modern" | "legacy";

export interface Recorded {
  http: string;
  rpc?: string;
  headers: IncomingHttpHeaders;
  params?: Record<string, unknown>;
}

export interface FakeTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface FakeOptions {
  mode: Mode;
  /** How a legacy server refuses `server/discover`: JSON-RPC error with this HTTP status. */
  discoverStatus?: 200 | 400;
  /** The server reads this JSON-RPC method and never answers it. */
  hangOn?: string;
  /** Every POST answers 302. */
  redirect?: boolean;
  /** `tools/list` carries 40 more tools, about 10 KB. */
  bigList?: boolean;
  /** `tools/list` answers this many tools per page, with a `nextCursor`. */
  pageSize?: number;
  /** The tools the server lists; also `fake.tools`, which a test may replace between calls. */
  tools?: FakeTool[];
  serverInfo?: { name: string; version: string };
  /** A JSON-RPC method answered only after this many milliseconds. */
  delay?: Record<string, number>;
  /** The DELETE that ends a legacy session is never answered. */
  hangDelete?: boolean;
  /** Modern mode only: the JSON text of the `tools` array of `tools/list`, sent as is (for what JSON.stringify cannot write). */
  rawTools?: string;
  /** JSON-RPC methods answered with a 200 whose body is not JSON-RPC at all. */
  garbage?: string[];
  /** A JSON-RPC method answered with this plain HTTP status and no JSON-RPC body (a broken gateway, say). */
  httpStatus?: Record<string, number>;
  /** Modern mode only: a `tools/call` without `requestState` answers `input_required`, so the client sends it again. */
  askAgain?: boolean;
  /** What a `tools/call` gets instead of its answer: a 202, or a 200 whose JSON holds no response to that request. */
  unanswered?: "accepted" | "empty" | "error without id" | "notification";
  /** Legacy mode only: the stream with the first page of `tools/list` starts with a `ping` of the server. */
  ping?: boolean;
}

export const SESSION = "session-1";

export const DEFAULT_TOOLS: FakeTool[] = [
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
  { name: "huge", description: "Answers more than a call may read", inputSchema: { type: "object", properties: {} } },
  { name: "explode", description: "Answers a JSON-RPC error", inputSchema: { type: "object", properties: {} } },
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

export async function startFake(options: FakeOptions) {
  const modern = options.mode === "modern";
  const log: Recorded[] = [];
  const state = { tools: options.tools ?? DEFAULT_TOOLS, hangOn: options.hangOn };
  const info = options.serverInfo ?? { name: "fake-mcp", version: "1.2.3" };
  let hangClosed!: () => void;
  const slowClosed = new Promise<void>((resolve) => (hangClosed = resolve));
  let deleteClosed!: () => void;
  const deleteGone = new Promise<void>((resolve) => (deleteClosed = resolve));

  const server: Server = createServer(async (req, res) => {
    const body = await readBody(req);
    const message = body ? (JSON.parse(body) as { id?: number; method?: string; params?: Record<string, unknown> }) : undefined;
    log.push({ http: req.method ?? "", rpc: message?.method, headers: req.headers, params: message?.params });

    if (options.redirect) {
      res.writeHead(302, { location: "http://169.254.169.254/" });
      return void res.end();
    }
    if (req.method === "GET") return void res.writeHead(405).end();
    if (req.method === "DELETE") {
      if (!options.hangDelete) return void res.writeHead(204).end();
      res.on("close", () => deleteClosed());
      return;
    }
    if (!message) return void res.writeHead(400).end();
    // The client's answer to a request of the server.
    if (message.method === undefined) return void res.writeHead(202).end();
    if (message.method === state.hangOn) return;
    const wait = options.delay?.[message.method];
    if (wait !== undefined) await new Promise((resolve) => setTimeout(resolve, wait));
    const plain = options.httpStatus?.[message.method];
    if (plain !== undefined) return void res.writeHead(plain, { "content-type": "text/plain" }).end("gateway said no");

    if (options.garbage?.includes(message.method)) return json(res, 200, { hello: "world" });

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
          _meta: { "io.modelcontextprotocol/serverInfo": info },
        }),
      );
    }
    if (message.method === "initialize") {
      return json(res, 200, answer({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: info }), { "mcp-session-id": SESSION });
    }
    if (!modern && req.headers["mcp-session-id"] !== SESSION) return fail(400, -32000, "Missing session");
    if (message.method === "notifications/initialized") return void res.writeHead(202).end();

    let result: object | undefined;
    if (message.method === "tools/list" && options.rawTools !== undefined) {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(`{"jsonrpc":"2.0","id":${message.id},"result":{"resultType":"complete","tools":${options.rawTools}}}`);
    }
    if (message.method === "tools/list") {
      const extra = options.bigList ? Array.from({ length: 40 }, (_, i) => ({ name: `bulk${i}`, description: "d".repeat(250), inputSchema: { type: "object" } })) : [];
      const all = [...state.tools, ...extra];
      const start = Number(message.params?.["cursor"] ?? 0);
      const end = options.pageSize === undefined ? all.length : start + options.pageSize;
      result = { tools: all.slice(start, end), ...(end < all.length && { nextCursor: String(end) }) };
    } else if (message.method === "tools/call") {
      if (options.unanswered === "accepted") return void res.writeHead(202).end();
      if (options.unanswered === "empty") return json(res, 200, []);
      if (options.unanswered === "error without id") return json(res, 200, { jsonrpc: "2.0", error: { code: -32000, message: "no" } });
      if (options.unanswered === "notification") return json(res, 200, { jsonrpc: "2.0", method: "notifications/message", params: {} });
      if (options.askAgain && message.params?.["requestState"] === undefined) {
        return json(res, 200, { jsonrpc: "2.0", id: message.id, result: { resultType: "input_required", requestState: "round-2" } });
      }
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
        case "huge":
          result = { content: [{ type: "text", text: "x".repeat(100 * 1024) }] };
          break;
        case "explode":
          return fail(200, -32603, "internal failure of the tool");
        case "mixed":
          result = { content: [{ type: "text", text: "first" }, { type: "image", data: "AAAA", mimeType: "image/png" }, { type: "text", text: "second" }] };
          break;
        default:
          return fail(200, -32602, "Unknown tool");
      }
    }
    if (!result) return fail(200, -32601, "Method not found");
    if (modern) return json(res, 200, answer(result));
    // Legacy servers answer a POST with an SSE stream: one message event, then the stream ends.
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (options.ping && message.method === "tools/list" && message.params?.["cursor"] === undefined) res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 900, method: "ping" })}\n\n`);
    res.end(`event: message\ndata: ${JSON.stringify(answer(result))}\n\n`);
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    log,
    slowClosed,
    /** Resolves when the client gives up on a DELETE that `hangDelete` never answered. */
    deleteGone,
    /** The tools the server lists now: replace them to simulate a server that changes. */
    get tools() {
      return state.tools;
    },
    set tools(next: FakeTool[]) {
      state.tools = next;
    },
    /** The JSON-RPC method the server reads and never answers: set it after listing to make a server that goes quiet. */
    get hangOn() {
      return state.hangOn;
    },
    set hangOn(method: string | undefined) {
      state.hangOn = method;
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

export async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (caught: unknown) => caught,
  );
}

/** The error and every `cause` below it, outermost first. */
export function chain(error: unknown): unknown[] {
  const links: unknown[] = [];
  for (let link = error; link !== undefined && links.length < 10; link = (link as { cause?: unknown }).cause) links.push(link);
  return links;
}

export function outboundCode(error: unknown): string | undefined {
  return chain(error).find((link): link is OutboundError => link instanceof OutboundError)?.code;
}