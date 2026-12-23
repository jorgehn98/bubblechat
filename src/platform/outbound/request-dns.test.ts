import { createSocket, type Socket } from "node:dgram";
import type * as dnsModule from "node:dns";
import { once } from "node:events";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { createPinnedLookup } from "./request";

// The real c-ares resolver against a local DNS server: request.test.ts scripts the resolver, so it cannot show what a lost packet does.
const dns = vi.hoisted(() => ({ port: 0 }));
vi.mock("node:dns", async (importOriginal) => {
  const actual = await importOriginal<typeof dnsModule>();
  class Resolver extends actual.Resolver {
    constructor(options?: dnsModule.ResolverOptions) {
      super(options);
      this.setServers([`127.0.0.1:${dns.port}`]);
    }
  }
  return { ...actual, default: { ...actual, Resolver }, Resolver };
});

const TYPE_A = 1;
let queriesForA = 0;
let server: Socket;

/** The answer to a query: 8.8.8.8 for an A, no records for anything else. */
function answerTo(query: Buffer): Buffer {
  let end = 12;
  while (query[end] !== 0) end += query[end]! + 1;
  const question = query.subarray(12, end + 5);
  const isA = query.readUInt16BE(end + 1) === TYPE_A;
  const head = Buffer.from([query[0]!, query[1]!, 0x81, 0x80, 0, 1, 0, isA ? 1 : 0, 0, 0, 0, 0]);
  const record = Buffer.from([0xc0, 12, 0, TYPE_A, 0, 1, 0, 0, 0, 60, 0, 4, 8, 8, 8, 8]);
  return Buffer.concat(isA ? [head, question, record] : [head, question]);
}

beforeAll(async () => {
  server = createSocket("udp4", (query, from) => {
    const answer = answerTo(query);
    // The first A query is lost on the way.
    if (answer[7] === 1 && ++queriesForA === 1) return;
    server.send(answer, from.port, from.address);
  });
  server.bind(0, "127.0.0.1");
  await once(server, "listening");
  dns.port = server.address().port;
});
afterAll(() => void server.close());

it("asks again when a DNS packet is lost, instead of failing the call", { timeout: 10_000 }, async () => {
  const found = await new Promise((resolve) => {
    createPinnedLookup().lookup("hooks.example", { all: true }, (error, addresses) => resolve(error ?? addresses));
  });
  expect(found).toEqual([{ address: "8.8.8.8", family: 4 }]);
  expect(queriesForA).toBe(2);
});
