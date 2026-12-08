import type * as dnsModule from "node:dns";
import { once } from "node:events";
import { createServer, get as httpGet, setGlobalProxyFromEnv, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type * as addressModule from "./address";
import { OutboundError } from "./errors";
import { createPinnedLookup, request, type OutboundRequest } from "./request";

type Answer = { address: string; family: 4 | 6 }[] | "hang" | "notfound";
type QueryCallback = (error: Error | null, addresses: string[]) => void;

// Every name the tests use is scripted here, for both resolvers: the c-ares
// Resolver of the pinned path and the system lookup of internal hosts. Names not
// in the table are not found, so no test touches real DNS.
const { fakeDns, resolvers, treatAsPublic } = vi.hoisted(() => ({
  fakeDns: new Map<string, Answer>(),
  resolvers: [] as { options: { timeout: number; tries: number }; queries: string[]; cancelled: boolean }[],
  // Lets one test reach the local server through the pinned path, which would
  // otherwise refuse 127.0.0.1 like any loopback address.
  treatAsPublic: new Set<string>(),
}));

// Function declarations are hoisted, so the mock factory below can use them.
function dnsError(code: string, syscall: string, hostname: string) {
  return Object.assign(new Error(`${syscall} ${code} ${hostname}`), { code, syscall, hostname });
}

function fakeLookup(hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) {
  const answer = fakeDns.get(hostname) ?? "notfound";
  if (answer === "hang") return;
  if (answer === "notfound") return process.nextTick(callback, dnsError("ENOTFOUND", "getaddrinfo", hostname));
  if (options.all) return process.nextTick(callback, null, answer);
  process.nextTick(callback, null, answer[0]!.address, answer[0]!.family);
}

vi.mock("node:dns", async (importOriginal) => {
  const actual = await importOriginal<typeof dnsModule>();

  class Resolver {
    private readonly state;
    private readonly waiting: QueryCallback[] = [];

    constructor(options: { timeout: number; tries: number }) {
      this.state = { options, queries: [] as string[], cancelled: false };
      resolvers.push(this.state);
    }

    private query(hostname: string, family: 4 | 6, callback: QueryCallback) {
      this.state.queries.push(`${hostname}/${family}`);
      const answer = fakeDns.get(hostname) ?? "notfound";
      if (answer === "hang") return void this.waiting.push(callback);
      if (answer === "notfound") return process.nextTick(callback, dnsError("ENOTFOUND", "queryA", hostname), []);
      const addresses = answer.filter((entry) => entry.family === family).map((entry) => entry.address);
      if (addresses.length === 0) return process.nextTick(callback, dnsError("ENODATA", "queryA", hostname), []);
      process.nextTick(callback, null, addresses);
    }

    resolve4(hostname: string, callback: QueryCallback) {
      this.query(hostname, 4, callback);
    }

    resolve6(hostname: string, callback: QueryCallback) {
      this.query(hostname, 6, callback);
    }

    cancel() {
      this.state.cancelled = true;
      for (const callback of this.waiting.splice(0)) callback(dnsError("ECANCELLED", "queryA", "x"), []);
    }
  }

  return { ...actual, default: { ...actual, lookup: fakeLookup, Resolver }, lookup: fakeLookup, Resolver };
});

vi.mock("./address", async (importOriginal) => {
  const actual = await importOriginal<typeof addressModule>();
  return { isPublicAddress: (address: string) => treatAsPublic.has(address) || actual.isPublicAddress(address) };
});

async function listen<T extends Server | ReturnType<typeof createTcpServer>>(server: T): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

const server = createServer((req, res) => {
  switch (req.url?.split("?")[0]) {
    case "/ok":
      return res.end("hello");
    case "/big":
      return res.end("x".repeat(1000));
    case "/teapot":
      res.statusCode = 418;
      return res.end("short and stout");
    case "/redirect":
      res.writeHead(302, { location: "http://169.254.169.254/" });
      return res.end();
    case "/stall":
      // Headers and a first chunk, then nothing: the body never ends.
      res.writeHead(200);
      return void res.write("partial");
    case "/echo": {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () =>
        res.end(JSON.stringify({ method: req.method, header: req.headers["x-test"], body: Buffer.concat(chunks).toString() })),
      );
      return;
    }
    default:
      return; // never answers
  }
});

let port = 0;
let base = "";

beforeAll(async () => {
  port = await listen(server);
  base = `http://127.0.0.1:${port}`;
});

afterEach(() => {
  fakeDns.clear();
  resolvers.length = 0;
  treatAsPublic.clear();
});

afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await once(server, "close");
});

const internal = ["127.0.0.1"];

function call(overrides: Partial<OutboundRequest> & Pick<OutboundRequest, "url">) {
  return request({ method: "GET", timeoutMs: 2000, internalHosts: [], ...overrides });
}

async function failure(promise: Promise<unknown>): Promise<OutboundError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(OutboundError);
  return error as OutboundError;
}

const text = (body: Uint8Array | undefined) => new TextDecoder().decode(body);

const trackedResources = new Set(["Timeout", "TCPSocketWrap", "ConnectWrap"]);

function activeResources(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const resource of process.getActiveResourcesInfo()) {
    if (trackedResources.has(resource)) counts[resource] = (counts[resource] ?? 0) + 1;
  }
  return counts;
}

// Nothing new is left once every count is back at or below the baseline (sockets of
// earlier tests may still be closing). Sockets close a few event-loop turns after
// destroy(), so wait a bounded number of turns.
async function expectNothingLeftSince(baseline: Record<string, number>) {
  const leftovers = () =>
    Object.entries(activeResources()).filter(([resource, count]) => count > (baseline[resource] ?? 0));
  for (let turn = 0; turn < 200 && leftovers().length > 0; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  expect(leftovers()).toEqual([]);
}

describe("request", () => {
  it("returns the status and the body up to the cap", async () => {
    const response = await call({ url: `${base}/ok`, internalHosts: internal, maxResponseBytes: 1024 });
    expect(response.status).toBe(200);
    expect(response.body).toBeInstanceOf(Uint8Array);
    expect(text(response.body)).toBe("hello");
    expect(response.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("sends the method, headers and body", async () => {
    const response = await call({
      url: `${base}/echo`,
      method: "POST",
      headers: { "x-test": "yes", "content-type": "text/plain" },
      body: new TextEncoder().encode("ping"),
      internalHosts: internal,
      maxResponseBytes: 1024,
    });
    expect(JSON.parse(text(response.body))).toEqual({ method: "POST", header: "yes", body: "ping" });
  });

  it("returns non-2xx statuses for the caller to judge", async () => {
    const response = await call({ url: `${base}/teapot`, internalHosts: internal, maxResponseBytes: 1024 });
    expect(response.status).toBe(418);
    expect(text(response.body)).toBe("short and stout");
  });

  it.each([undefined, 0])("does not read the body when the cap is %s", async (maxResponseBytes) => {
    const response = await call({ url: `${base}/ok`, internalHosts: internal, maxResponseBytes });
    expect(response).toEqual({ status: 200, durationMs: expect.any(Number) });
  });

  it("accepts a body exactly at the cap and refuses one byte more", async () => {
    const atCap = await call({ url: `${base}/big`, internalHosts: internal, maxResponseBytes: 1000 });
    expect(atCap.body?.length).toBe(1000);
    const overCap = call({ url: `${base}/big`, internalHosts: internal, maxResponseBytes: 999 });
    expect((await failure(overCap)).code).toBe("response_too_large");
  });

  it("refuses redirects", async () => {
    const redirect = call({ url: `${base}/redirect`, internalHosts: internal });
    expect((await failure(redirect)).code).toBe("redirect_refused");
  });

  it("times out a server that never answers", async () => {
    const hang = call({ url: `${base}/hang`, internalHosts: internal, timeoutMs: 100 });
    expect((await failure(hang)).code).toBe("timeout");
  });

  it("counts reading the body in the deadline", async () => {
    const stall = call({ url: `${base}/stall`, internalHosts: internal, maxResponseBytes: 1024, timeoutMs: 100 });
    expect((await failure(stall)).code).toBe("timeout");
  });

  it("counts name resolution in the deadline and cancels the queries", async () => {
    fakeDns.set("slow.example", "hang");
    const slow = call({ url: "https://slow.example/", timeoutMs: 100 });
    expect((await failure(slow)).code).toBe("timeout");
    expect(resolvers).toHaveLength(1);
    expect(resolvers[0]!.options.tries).toBe(1);
    expect(resolvers[0]!.options.timeout).toBeGreaterThan(0);
    expect(resolvers[0]!.options.timeout).toBeLessThanOrEqual(100);
    expect(resolvers[0]!.queries).toEqual(["slow.example/4", "slow.example/6"]);
    expect(resolvers[0]!.cancelled).toBe(true);
  });

  it("blocks loopback by name or IP unless the host is internal", async () => {
    fakeDns.set("loopback.test", [{ address: "127.0.0.1", family: 4 }]);
    expect((await failure(call({ url: `https://loopback.test:${port}/ok` }))).code).toBe("blocked_address");
    expect((await failure(call({ url: `https://127.0.0.1:${port}/ok` }))).code).toBe("blocked_address");
    expect((await failure(call({ url: `http://127.0.0.1:${port}/ok` }))).code).toBe("invalid_url");

    // Internal names go to the system lookup, not to the pinned resolver.
    const byName = await call({ url: `http://loopback.test:${port}/ok`, internalHosts: ["LOOPBACK.TEST"] });
    expect(byName.status).toBe(200);
    expect(resolvers).toHaveLength(1);
  });

  it.each<[string, Answer]>([
    ["a private address", [{ address: "10.0.0.5", family: 4 }]],
    ["cloud metadata", [{ address: "169.254.169.254", family: 4 }]],
    ["mapped loopback", [{ address: "::ffff:127.0.0.1", family: 6 }]],
    [
      "a mix of public and private addresses",
      [
        { address: "8.8.8.8", family: 4 },
        { address: "2606:4700::1111", family: 6 },
        { address: "192.168.1.10", family: 4 },
      ],
    ],
    [
      "a private address in the other family",
      [
        { address: "8.8.8.8", family: 4 },
        { address: "fd00::1", family: 6 },
      ],
    ],
  ])("blocks a public-looking name that resolves to %s", async (_, answer) => {
    fakeDns.set("hooks.example", answer);
    expect((await failure(call({ url: "https://hooks.example/x" }))).code).toBe("blocked_address");
  });

  it("fails with dns_failed when neither family answers", async () => {
    fakeDns.set("missing.example", "notfound");
    expect((await failure(call({ url: "https://missing.example/x" }))).code).toBe("dns_failed");
  });

  it("maps a refused connection to network", async () => {
    const closed = createServer();
    const closedPort = await listen(closed);
    closed.close();
    await once(closed, "close");
    const refused = call({ url: `http://127.0.0.1:${closedPort}/`, internalHosts: internal });
    expect((await failure(refused)).code).toBe("network");
  });

  it("connects to exactly the validated address, with the URL's host name as SNI", async () => {
    const helloes: Buffer[] = [];
    const tls = createTcpServer((socket) => {
      socket.once("data", (chunk: Buffer) => {
        helloes.push(chunk);
        socket.destroy();
      });
    });
    const tlsPort = await listen(tls);
    try {
      treatAsPublic.add("127.0.0.1");
      fakeDns.set("pinned.example", [{ address: "127.0.0.1", family: 4 }]);

      // pinned.example exists only in the fake resolver, so reaching this server
      // proves the socket used the address the lookup validated.
      const pinned = call({ url: `https://pinned.example:${tlsPort}/x` });
      expect((await failure(pinned)).code).toBe("network");
      expect(helloes).toHaveLength(1);
      expect(helloes[0]?.includes("pinned.example")).toBe(true);
      expect(resolvers).toHaveLength(1);
    } finally {
      tls.close();
    }
  });

  it("never goes through a proxy configured from the environment", async () => {
    let proxied = 0;
    const proxy = createServer((_, res) => {
      proxied += 1;
      res.end("proxied");
    });
    const proxyPort = await listen(proxy);
    // Only this variable: no NO_PROXY from the real environment can exempt the target.
    const proxyEnv = { HTTP_PROXY: `http://127.0.0.1:${proxyPort}` } as Parameters<typeof setGlobalProxyFromEnv>[0];
    const restore = setGlobalProxyFromEnv(proxyEnv);
    try {
      // Control: the global agent does use the proxy, so the setup is effective.
      await new Promise<void>((resolve, reject) => {
        httpGet(`${base}/ok`, (res) => res.resume().on("end", resolve)).on("error", reject);
      });
      expect(proxied).toBe(1);

      const response = await call({ url: `${base}/ok`, internalHosts: internal, maxResponseBytes: 1024 });
      expect(text(response.body)).toBe("hello");
      expect(proxied).toBe(1);
    } finally {
      restore();
      proxy.closeAllConnections();
      proxy.close();
    }
  });

  it.each<[string, Partial<OutboundRequest>]>([
    ["an invalid method", { method: "GE T" }],
    ["a header name with a space", { headers: { "x test": "1" } }],
    ["a header value with CR/LF", { headers: { "x-test": "a\r\nx-injected: 1" } }],
    ["a header value outside Latin-1", { headers: { "x-test": "中文" } }],
    ["an undefined header value", { headers: { "x-test": undefined as unknown as string } }],
    ["a body that is neither text nor bytes", { method: "POST", body: 123 as unknown as string }],
  ])("rejects %s with invalid_request and leaves no timer or socket behind", async (_, overrides) => {
    const baseline = activeResources();
    const invalid = call({ url: `${base}/echo`, internalHosts: internal, ...overrides });
    expect((await failure(invalid)).code).toBe("invalid_request");
    await expectNothingLeftSince(baseline);
  });

  it.each([
    "Host",
    "CONNECTION",
    "keep-alive",
    "Transfer-Encoding",
    "te",
    "Upgrade",
    "content-length",
    "Trailer",
    "Proxy-Authorization",
    "proxy-connection",
  ])("refuses the caller header %s", async (name) => {
    const forbidden = call({ url: `${base}/ok`, internalHosts: internal, headers: { [name]: "x" } });
    expect((await failure(forbidden)).code).toBe("invalid_request");
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648])(
    "rejects a timeoutMs of %s as a programming error",
    async (timeoutMs) => {
      await expect(call({ url: `${base}/ok`, internalHosts: internal, timeoutMs })).rejects.toThrow(TypeError);
    },
  );

  it("accepts the largest timeoutMs setTimeout allows", async () => {
    const response = await call({ url: `${base}/ok`, internalHosts: internal, timeoutMs: 2_147_483_647 });
    expect(response.status).toBe(200);
  });

  it("keeps the URL, host, headers and addresses out of errors", async () => {
    const closed = createServer();
    const closedPort = await listen(closed);
    closed.close();
    await once(closed, "close");
    fakeDns.set("secret-missing.example", "notfound");
    fakeDns.set("secret-private.example", [{ address: "10.9.8.7", family: 4 }]);
    fakeDns.set("secret-internal.test", [{ address: "127.0.0.1", family: 4 }]);
    const headers = { authorization: "Bearer secret-token" };
    const viaInternalName = ["secret-internal.test"];
    const failures: [string, Promise<unknown>][] = [
      ["invalid_url", call({ url: "http://secret-public.example/secret-path", headers })],
      ["invalid_request", call({ url: `${base}/ok?secret=1`, internalHosts: internal, headers: { "Proxy-Authorization": "secret" } })],
      ["dns_failed", call({ url: "https://secret-missing.example/secret-path", headers })],
      ["blocked_address", call({ url: "https://secret-private.example/secret-path", headers })],
      // Node's own message here is "connect ECONNREFUSED 127.0.0.1:<port>".
      ["network", call({ url: `http://secret-internal.test:${closedPort}/secret-path`, internalHosts: viaInternalName, headers })],
      ["redirect_refused", call({ url: `http://secret-internal.test:${port}/redirect?secret=1`, internalHosts: viaInternalName, headers })],
      [
        "response_too_large",
        call({ url: `http://secret-internal.test:${port}/big?secret=1`, internalHosts: viaInternalName, headers, maxResponseBytes: 10 }),
      ],
      ["timeout", call({ url: `http://secret-internal.test:${port}/hang?secret=1`, internalHosts: viaInternalName, headers, timeoutMs: 50 })],
    ];
    const leak = new RegExp(`secret|10\\.9\\.8\\.7|127\\.0\\.0\\.1|${port}|${closedPort}`);
    for (const [code, pending] of failures) {
      const error = await failure(pending);
      expect(error.code).toBe(code);
      expect(error.message).toBe(code);
      expect(error.cause).toBeUndefined();
      expect(String(error)).not.toMatch(leak);
    }
  });
});

describe("createPinnedLookup", () => {
  type Result = { error: Error | null; address: unknown; family?: number };

  function lookupOnce(all: boolean, deadline = performance.now() + 5000) {
    const pinned = createPinnedLookup(deadline);
    return new Promise<Result>((resolve) => {
      pinned.lookup("public.example", { all }, (error, address, family) => resolve({ error, address, family }));
    });
  }

  const publicAnswer: Answer = [
    { address: "2606:4700::1111", family: 6 },
    { address: "8.8.8.8", family: 4 },
  ];

  it("hands over every validated address, IPv4 first, when net asks for all of them", async () => {
    fakeDns.set("public.example", publicAnswer);
    expect(await lookupOnce(true)).toEqual({
      error: null,
      address: [
        { address: "8.8.8.8", family: 4 },
        { address: "2606:4700::1111", family: 6 },
      ],
      family: undefined,
    });
  });

  it("hands over the first validated address in the single-address form", async () => {
    fakeDns.set("public.example", publicAnswer);
    expect(await lookupOnce(false)).toEqual({ error: null, address: "8.8.8.8", family: 4 });
  });

  it("uses one family when the other has no records", async () => {
    fakeDns.set("public.example", [{ address: "2606:4700::1111", family: 6 }]);
    expect(await lookupOnce(false)).toEqual({ error: null, address: "2606:4700::1111", family: 6 });
  });

  it("fails the single-address form too when any address is private", async () => {
    fakeDns.set("public.example", [...publicAnswer, { address: "fd00::1", family: 6 }]);
    const { error } = await lookupOnce(false);
    expect(error).toBeInstanceOf(OutboundError);
    expect((error as OutboundError).code).toBe("blocked_address");
  });

  it("gives its resolver the remaining deadline and a single try", async () => {
    fakeDns.set("public.example", publicAnswer);
    await lookupOnce(true, performance.now() + 3000);
    expect(resolvers).toHaveLength(1);
    expect(resolvers[0]!.options.tries).toBe(1);
    expect(resolvers[0]!.options.timeout).toBeGreaterThan(2500);
    expect(resolvers[0]!.options.timeout).toBeLessThanOrEqual(3000);
  });
});