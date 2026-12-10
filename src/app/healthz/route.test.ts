import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/platform/db";

import { GET } from "./route";

// A database that is frozen rather than down: the connection opens and nothing ever answers.
const sockets: Socket[] = [];
let server: Server;

beforeAll(async () => {
  server = createServer((socket) => sockets.push(socket.on("error", () => {})));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("DATABASE_URL", `postgres://u:p@127.0.0.1:${(server.address() as AddressInfo).port}/db`);
  vi.stubEnv("BUBBLECHAT_PUBLIC_URL", "http://localhost:3000");
  vi.stubEnv("BUBBLECHAT_SECRET_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("ADMIN_EMAIL", "admin@example.test");
  vi.stubEnv("ADMIN_PASSWORD", "correct horse battery");
});

afterAll(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => server.close(resolve));
  await closeDb();
  vi.unstubAllEnvs();
});

describe("GET /healthz with a database that does not answer", () => {
  // The compose healthcheck gives up after 5 s, and so would a monitor.
  it("answers 503 before the healthcheck's 5 seconds run out", { timeout: 5_000 }, async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "error", checks: { database: "fail", worker: "fail" } });
    expect(logged.mock.calls.flat()).toEqual(
      expect.arrayContaining(["Database ping failed: DEADLINE_EXCEEDED", "Worker health check failed: DEADLINE_EXCEEDED"]),
    );
    logged.mockRestore();
  });
});
