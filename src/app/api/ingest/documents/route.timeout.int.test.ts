import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createClient } from "@/cores/clients";
import { createIngestKey } from "@/cores/ingest";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { readTurns, userUploads } from "../../_lib/upload";
import { POST } from "./route";

// Only this file shortens the deadline, so the streaming cut tests elsewhere never race a loaded CI clock.
vi.mock("@/app/api/_lib/upload", async (original) => ({ ...(await original<object>()), BODY_DEADLINE_MS: 150 }));

const admin: Scope = { kind: "admin", userId: randomUUID() };
const ENDPOINT = "http://localhost:3000/api/ingest/documents";

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

async function newKey() {
  const clientId = (await createClient(admin, { name: `Ingest timeout ${randomUUID().slice(0, 8)}` })).id;
  const { key } = await createIngestKey(admin, clientId);
  const [endpoint] = [...(await getDb().execute<{ id: string }>(sql`select id from ing_endpoints where client_id = ${clientId}`))];
  return { key, keyId: endpoint!.id };
}

describe("POST /api/ingest/documents: body deadline", () => {
  it("cuts a body that never ends with 408 and frees its slot and turn", async () => {
    const { key, keyId } = await newKey();
    const never = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('--x\r\ncontent-disposition: form-data; name="file"; filename="a.txt"\r\n\r\nabc'));
      },
    });
    const started = Date.now();
    const response = await POST(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "multipart/form-data; boundary=x", "content-length": "5000000" },
        body: never,
        duplex: "half",
      } as RequestInit),
    );
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(response.status).toBe(408);
    expect(await response.json()).toEqual({ error: "timeout" });
    const place = userUploads.tryAcquire(`ingest:${keyId}`);
    expect(place).not.toBeNull();
    place?.();
    const turns = await Promise.all([readTurns.take(), readTurns.take()]);
    for (const release of turns) release();
  });
});
