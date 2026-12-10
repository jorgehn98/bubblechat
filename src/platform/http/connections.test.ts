import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { abortPendingResponses, closeAllConnections, closeStalledConnections, stalledSockets, trackConnections } from "./connections";

describe("stalledSockets", () => {
  it("keeps only the sockets holding a request that arrived whole", () => {
    const [idle, partialBody, answering, noRequest] = ["idle", "partialBody", "answering", "noRequest"];
    const pending = [
      { socket: partialBody, complete: false },
      { socket: answering, complete: true },
    ];
    expect(stalledSockets([idle, partialBody, answering, noRequest], pending)).toEqual([idle, partialBody, noRequest]);
  });
});

describe("closeStalledConnections on a server that is shutting down", () => {
  let server: Server;
  let clients: Socket[] = [];
  afterEach(() => {
    for (const client of clients) client.destroy();
    clients = [];
    server.closeAllConnections();
    server.close();
  });

  async function open(): Promise<Socket> {
    const client = connect((server.address() as AddressInfo).port, "127.0.0.1");
    clients.push(client);
    await once(client, "connect");
    return client;
  }

  it("cuts half-sent headers and half-sent bodies but lets a request being answered finish", async () => {
    trackConnections();
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let parsed!: () => void;
    const bothParsed = new Promise<void>((resolve) => (parsed = resolve));
    let seen = 0;
    server = createServer((request, response) => {
      if (++seen === 2) parsed();
      if (request.url === "/slow") void released.then(() => response.end("done"));
      else request.resume();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");

    const answered = await open();
    answered.write("POST /slow HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\nhi");
    const headers = await open();
    headers.write("GET /a HTTP/1.1\r\nHost: x\r\n");
    const body = await open();
    body.write("POST /b HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\nhalf");
    const silent = await open();

    // Wait until the server has parsed the two requests whose headers are complete.
    await bothParsed;
    const closed = [headers, body, silent].map((client) => once(client, "close"));
    const reply = new Promise<string>((resolve) => answered.once("data", (chunk: Buffer) => resolve(chunk.toString())));

    server.close();
    closeStalledConnections();
    await Promise.all(closed);
    expect(answered.destroyed).toBe(false);

    release();
    expect(await reply).toContain("done");
  });
});

describe("abortPendingResponses and closeAllConnections", () => {
  let server: Server;
  let client: Socket;
  afterEach(() => {
    client.destroy();
    server.closeAllConnections();
    server.close();
  });

  it("tells a request in progress its client left while keeping the connection, then closes it", async () => {
    trackConnections();
    let arrived!: () => void;
    const requestArrived = new Promise<void>((resolve) => (arrived = resolve));
    let sawClose!: () => void;
    const handlerSawClose = new Promise<void>((resolve) => (sawClose = resolve));
    server = createServer((_request, response) => {
      response.once("close", sawClose);
      arrived();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    client = connect((server.address() as AddressInfo).port, "127.0.0.1");
    await once(client, "connect");
    client.write("GET /turn HTTP/1.1\r\nHost: x\r\n\r\n");
    await requestArrived;

    abortPendingResponses();
    await handlerSawClose;
    expect(client.destroyed).toBe(false);

    const closed = once(client, "close");
    closeAllConnections();
    await closed;
  });
});
