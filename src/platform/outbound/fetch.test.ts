import { once } from "node:events";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { OutboundError } from "./errors";
import { outboundFetch, type OutboundFetchOptions } from "./fetch";

let connections = 0;

function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  return new Promise((resolve) => {
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString()));
  });
}

async function route(req: IncomingMessage, res: ServerResponse) {
  switch (req.url?.split("?")[0]) {
    case "/ok":
      res.setHeader("Content-Type", "text/plain");
      // Same name twice, and a name with capitals: the client sees one lowercase name.
      res.setHeader("X-Multi", ["a", "b"]);
      res.setHeader("Mcp-Session-Id", "session-1");
      return res.end("hello");
    case "/big":
      return res.end("x".repeat(1000));
    case "/nocontent":
      res.statusCode = 204;
      return res.end();
    case "/redirect":
      res.writeHead(302, { location: "http://169.254.169.254/" });
      return res.end();
    case "/many-headers":
      return res.writeHead(200, Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`x-h${i}`, "v"]))).end();
    case "/hang":
      res.on("close", () => hangClosed());
      return;
    case "/stall":
      res.writeHead(200);
      return void res.write("partial");
    case "/echo": {
      const body = await readBody(req);
      res.end(JSON.stringify({ method: req.method, test: req.headers["x-test"], type: req.headers["content-type"], body }));
      return;
    }
    default:
      res.statusCode = 404;
      return res.end();
  }
}

let hangClosed: () => void = () => {};
const server: Server = createServer((req, res) => void route(req, res));
server.on("connection", () => (connections += 1));
let base = "";

beforeAll(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await once(server, "close");
});

const internalHosts = ["127.0.0.1"];

function build(overrides: Partial<OutboundFetchOptions> = {}) {
  return outboundFetch({ internalHosts, timeoutMs: 2000, maxResponseBytes: 1024, ...overrides });
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (caught: unknown) => caught,
  );
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  const error = await failure(promise);
  expect(error).toBeInstanceOf(OutboundError);
  return (error as OutboundError).code;
}

describe("outboundFetch", () => {
  it("returns a real Response with the status, the body and the lowercase response headers", async () => {
    const response = await build()(`${base}/ok`, { method: "POST" });
    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(response.headers.get("mcp-session-id")).toBe("session-1");
    expect(response.headers.get("x-multi")).toBe("a, b");
    expect(await response.text()).toBe("hello");
  });

  it("accepts a URL as input and hands over a body that can be read as JSON", async () => {
    const response = await build()(new URL(`${base}/echo`), { method: "POST", body: "{}" });
    expect(await response.json()).toMatchObject({ method: "POST", body: "{}" });
  });

  it("upper-cases the method and sends it with the body", async () => {
    const response = await build()(`${base}/echo`, { method: "delete" });
    expect(await response.json()).toMatchObject({ method: "DELETE" });
  });

  it.each<[string, HeadersInit]>([
    ["a record", { "X-Test": "yes", "Content-Type": "application/json" }],
    ["a Headers object", new Headers({ "X-Test": "yes", "Content-Type": "application/json" })],
    [
      "an array of pairs",
      [
        ["X-Test", "yes"],
        ["Content-Type", "application/json"],
      ],
    ],
  ])("flattens headers given as %s", async (_, headers) => {
    const response = await build()(`${base}/echo`, { method: "POST", headers });
    expect(await response.json()).toMatchObject({ test: "yes", type: "application/json" });
  });

  it("joins a header given twice", async () => {
    const headers = new Headers();
    headers.append("x-test", "one");
    headers.append("X-Test", "two");
    const response = await build()(`${base}/echo`, { method: "POST", headers });
    expect(await response.json()).toMatchObject({ test: "one, two" });
  });

  it.each<[string, () => string | Uint8Array | ArrayBuffer | ArrayBufferView]>([
    ["a string", () => "zażółć"],
    ["a Uint8Array", () => new TextEncoder().encode("zażółć")],
    ["an ArrayBuffer", () => new TextEncoder().encode("zażółć").buffer],
    // The view covers only the middle of a larger buffer: the offset must be honoured.
    ["a view over part of a buffer", () => new TextEncoder().encode("..zażółć..").subarray(2, -2)],
    ["a DataView", () => new DataView(new TextEncoder().encode("..zażółć..").buffer, 2, 10)],
  ])("sends %s as the body", async (_, body) => {
    const response = await build()(`${base}/echo`, { method: "POST", body: body() as BodyInit });
    expect(await response.json()).toMatchObject({ body: "zażółć" });
  });

  it.each<[string, () => BodyInit]>([
    ["a stream", () => new ReadableStream()],
    ["FormData", () => new FormData()],
    ["a Blob", () => new Blob(["x"])],
    ["URLSearchParams", () => new URLSearchParams({ a: "1" })],
  ])("refuses %s as the body with invalid_request, before any connection", async (_, body) => {
    const before = connections;
    expect(await codeOf(build()(`${base}/echo`, { method: "POST", body: body() }))).toBe("invalid_request");
    expect(connections).toBe(before);
  });

  it("refuses a Request object", async () => {
    const before = connections;
    expect(await codeOf(build()(new Request(`${base}/echo`, { method: "POST", body: "x" })))).toBe("invalid_request");
    expect(connections).toBe(before);
  });

  it.each([
    ["a forbidden header", { Host: "evil.example" }],
    ["a proxy header", { "Proxy-Authorization": "x" }],
    ["a header name with a space", { "x test": "1" }],
    ["a header value with CR/LF", { "x-test": "a\r\nx-injected: 1" }],
  ])("refuses %s with invalid_request", async (_, headers) => {
    expect(await codeOf(build()(`${base}/echo`, { method: "POST", headers }))).toBe("invalid_request");
  });

  it("answers a GET with a synthetic 405 and never reaches the server", async () => {
    const before = connections;
    const fetch = build();
    for (const init of [undefined, { method: "GET" }, { method: "get", headers: { accept: "text/event-stream" } }]) {
      const response = await fetch(`${base}/ok`, init);
      expect(response.status).toBe(405);
      expect(response.body).toBeNull();
    }
    // Not even a name that would be refused is resolved or connected to.
    expect((await fetch("https://10.0.0.1/stream")).status).toBe(405);
    expect(connections).toBe(before);
  });

  it("gives a null body to a status that cannot carry one", async () => {
    const response = await build()(`${base}/nocontent`, { method: "POST" });
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  it.each(["follow", "manual", "error"] as const)("refuses a redirect with redirect_refused when init.redirect is %s", async (redirect) => {
    expect(await codeOf(build()(`${base}/redirect`, { method: "POST", redirect }))).toBe("redirect_refused");
  });

  it("accepts a response exactly at the cap and refuses one byte more", async () => {
    const atCap = await build({ maxResponseBytes: 1000 })(`${base}/big`, { method: "POST" });
    expect((await atCap.text()).length).toBe(1000);
    expect(await codeOf(build({ maxResponseBytes: 999 })(`${base}/big`, { method: "POST" }))).toBe("response_too_large");
  });

  it("fails with response_too_large when the server sends more than 64 header names", async () => {
    expect(await codeOf(build()(`${base}/many-headers`, { method: "POST" }))).toBe("response_too_large");
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects a maxResponseBytes of %s when it is built", (maxResponseBytes) => {
    expect(() => build({ maxResponseBytes })).toThrow(TypeError);
  });

  it("times out a server that never answers, and one that stalls the body", async () => {
    expect(await codeOf(build({ timeoutMs: 100 })(`${base}/hang`, { method: "POST" }))).toBe("timeout");
    expect(await codeOf(build({ timeoutMs: 100 })(`${base}/stall`, { method: "POST" }))).toBe("timeout");
  });

  describe("signal", () => {
    it("rejects with the signal's reason, without connecting, when it is already aborted", async () => {
      const before = connections;
      const reason = new Error("stopped by the caller");
      const error = await failure(build()(`${base}/ok`, { method: "POST", signal: AbortSignal.abort(reason) }));
      expect(error).toBe(reason);
      expect(connections).toBe(before);
    });

    it("rejects with an AbortError, as fetch does, when the signal carries no reason", async () => {
      const error = await failure(build()(`${base}/ok`, { method: "POST", signal: AbortSignal.abort() }));
      expect(error).toMatchObject({ name: "AbortError" });
    });

    it("destroys the request and rejects with the reason when aborted in flight", async () => {
      const closed = new Promise<void>((resolve) => (hangClosed = resolve));
      const controller = new AbortController();
      const pending = failure(build({ timeoutMs: 10_000 })(`${base}/hang`, { method: "POST", signal: controller.signal }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      const reason = new Error("stop");
      controller.abort(reason);
      expect(await pending).toBe(reason);
      await closed;
    });
  });

  describe("SSRF", () => {
    // The names that resolve to private addresses are covered where the pinned
    // lookup lives (request.test.ts): this table proves the same refusals
    // reach the caller of fetch, with no connection made.
    it.each<[string, string, string]>([
      ["a private IPv4", "https://10.0.0.1/mcp", "blocked_address"],
      ["loopback", "https://127.0.0.1/mcp", "blocked_address"],
      ["decimal loopback", "https://2130706433/mcp", "blocked_address"],
      ["cloud metadata (link-local)", "https://169.254.169.254/latest/meta-data", "blocked_address"],
      ["IPv6 loopback", "https://[::1]/mcp", "blocked_address"],
      ["mapped loopback", "https://[::ffff:127.0.0.1]/mcp", "blocked_address"],
      ["unique local IPv6", "https://[fd00::1]/mcp", "blocked_address"],
      ["http to a host that is not internal", "http://example.com/mcp", "invalid_url"],
      ["http to a private IP that is not internal", "http://10.0.0.1/mcp", "invalid_url"],
      ["credentials in the URL", "https://user:pass@example.com/mcp", "invalid_url"],
      ["a scheme that is not http", "ftp://example.com/mcp", "invalid_url"],
      ["a backslash in the authority", "https://example.com\\@evil.test/mcp", "invalid_url"],
      ["not a URL", "not a url", "invalid_url"],
    ])("refuses %s with %s", async (_, url, code) => {
      const before = connections;
      expect(await codeOf(build({ internalHosts: [] })(url, { method: "POST" }))).toBe(code);
      expect(connections).toBe(before);
    });

    it("lets an internal host through over http", async () => {
      const response = await build()(`${base}/ok`, { method: "POST" });
      expect(response.status).toBe(200);
    });
  });
});
