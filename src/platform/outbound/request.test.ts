import type * as dnsModule from "node:dns";
import { once } from "node:events";
import { createServer, get as httpGet, setGlobalProxyFromEnv, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type * as addressModule from "./address";
import { OutboundError } from "./errors";
import { pinnedLookup, request, type OutboundRequest } from "./request";

type Answer = { address: string; family: number }[] | "hang" | "notfound";
type Callback = (error: Error | null, addresses?: unknown) => void;

// Names in fakeDns get a scripted answer; any other name uses the real resolver.
const { fakeDns, dnsCalls, treatAsPublic } = vi.hoisted(() => ({
  fakeDns: new Map<string, Answer>(),
  dnsCalls: [] as string[],
  // Lets one test reach the local server through the pinned path, which would
  // otherwise refuse 127.0.0.1 like any loopback address.
  treatAsPublic: new Set<string>(),
}));

vi.mock("node:dns", async (importOriginal) => {
  const actual = await importOriginal<typeof dnsModule>();
  const realLookup = actual.lookup as unknown as (hostname: string, options: unknown, callback: Callback) => void;
  const lookup = (hostname: string, options: unknown, callback: Callback) => {
    dnsCalls.push(hostname);
    const answer = fakeDns.get(hostname);
    if (answer === undefined) return realLookup(hostname, options, callback);
    if (answer === "hang") return;
    if (answer === "notfound") {
      const error = Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), {
        code: "ENOTFOUND",
        syscall: "getaddrinfo",
        hostname,
      });
      return process.nextTick(callback, error);
    }
    process.nextTick(callback, null, answer);
  };
  return { ...actual, default: { ...actual, lookup }, lookup };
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
  switch (req.url) {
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
  dnsCalls.length = 0;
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

  it("counts name resolution in the deadline", async () => {
    fakeDns.set("slow.example", "hang");
    const slow = call({ url: "https://slow.example/", timeoutMs: 100 });
    expect((await failure(slow)).code).toBe("timeout");
  });

  it("blocks loopback by name or IP unless the host is internal", async () => {
    expect((await failure(call({ url: `https://localhost:${port}/ok` }))).code).toBe("blocked_address");
    expect((await failure(call({ url: `https://127.0.0.1:${port}/ok` }))).code).toBe("blocked_address");
    expect((await failure(call({ url: `http://127.0.0.1:${port}/ok` }))).code).toBe("invalid_url");

    const byName = await call({ url: `http://localhost:${port}/ok`, internalHosts: ["LOCALHOST"] });
    expect(byName.status).toBe(200);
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
  ])("blocks a public-looking name that resolves to %s", async (_, answer) => {
    fakeDns.set("hooks.example", answer);
    expect((await failure(call({ url: "https://hooks.example/x" }))).code).toBe("blocked_address");
  });

  it("maps resolver failures to dns_failed", async () => {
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
      expect(dnsCalls.filter((name) => name === "pinned.example")).toHaveLength(1);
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

  it("keeps the URL, host, headers and addresses out of errors", async () => {
    fakeDns.set("secret-missing.example", "notfound");
    fakeDns.set("secret-private.example", [{ address: "10.9.8.7", family: 4 }]);
    const headers = { authorization: "Bearer secret-token" };
    const failures = [
      call({ url: "http://secret-public.example/secret-path", headers }),
      call({ url: "https://secret-missing.example/secret-path", headers }),
      call({ url: "https://secret-private.example/secret-path", headers }),
      call({ url: `${base}/hang?secret=1`, internalHosts: internal, headers, timeoutMs: 50 }),
    ];
    for (const pending of failures) {
      const error = await failure(pending);
      expect(error.message).toBe(error.code);
      expect(error.cause).toBeUndefined();
      expect(String(error)).not.toMatch(/secret|10\.9\.8\.7|127\.0\.0\.1/);
    }
  });
});

function askPinnedLookup(all: boolean) {
  return new Promise<{ error: Error | null; address: unknown; family?: number }>((resolve) => {
    pinnedLookup("public.example", { all }, (error, address, family) => resolve({ error, address, family }));
  });
}

describe("pinnedLookup", () => {
  const publicAnswer = [
    { address: "8.8.8.8", family: 4 },
    { address: "2606:4700::1111", family: 6 },
  ];

  it("hands over every validated address when net asks for all of them", async () => {
    fakeDns.set("public.example", publicAnswer);
    expect(await askPinnedLookup(true)).toEqual({ error: null, address: publicAnswer, family: undefined });
  });

  it("hands over the first validated address in the single-address form", async () => {
    fakeDns.set("public.example", publicAnswer);
    expect(await askPinnedLookup(false)).toEqual({ error: null, address: "8.8.8.8", family: 4 });
  });

  it("fails the single-address form too when any address is private", async () => {
    fakeDns.set("public.example", [...publicAnswer, { address: "fd00::1", family: 6 }]);
    const { error } = await askPinnedLookup(false);
    expect(error).toBeInstanceOf(OutboundError);
    expect((error as OutboundError).code).toBe("blocked_address");
  });
});