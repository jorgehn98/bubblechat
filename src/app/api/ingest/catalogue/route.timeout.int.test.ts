import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createClient } from "@/cores/clients";
import { createIngestKey } from "@/cores/ingest";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { uploadSlots } from "../../_lib/upload";
import { POST } from "./route";

// Only this file shortens the deadline, so the streaming cut tests elsewhere never race a loaded CI clock.
vi.mock("@/app/api/_lib/upload", async (original) => ({ ...(await original<object>()), BODY_DEADLINE_MS: 150 }));

const admin: Scope = { kind: "admin", userId: randomUUID() };
const ENDPOINT = "http://localhost:3000/api/ingest/catalogue";

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

async function newKey() {
  const clientId = (await createClient(admin, { name: `Ingest catalogue timeout ${randomUUID().slice(0, 8)}` })).id;
  const { key } = await createIngestKey(admin, clientId);
  const [endpoint] = [...(await getDb().execute<{ id: string }>(sql`select id from ing_endpoints where client_id = ${clientId}`))];
  return { key, keyId: endpoint!.id };
}

describe("POST /api/ingest/catalogue: body deadline", () => {
  it("cuts a stalled body with 408 and frees its slot", async () => {
    const { key, keyId } = await newKey();
    const never = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('--x\r\ncontent-disposition: form-data; name="file"; filename="a.csv"\r\n\r\nref\n'));
      },
    });
    const started = Date.now();
    const timedOut = await POST(
      new Request(ENDPOINT, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "multipart/form-data; boundary=x",
          "content-length": "5000000",
        },
        body: never,
        duplex: "half",
      } as RequestInit),
    );
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(timedOut.status).toBe(408);
    expect(await timedOut.json()).toEqual({ error: "timeout" });
    const place = uploadSlots.tryAcquire(`ingest:${keyId}`);
    expect(place).not.toBeNull();
    place?.();
  });
});
