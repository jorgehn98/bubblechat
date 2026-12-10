import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { extractJob, extractQueued, ingest, ingestJob } from "@/cores/knowledge";
import type * as Models from "@/cores/models";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { registerJob, startWorker, stopWorker } from "@/platform/jobs";

import { documentsOf, seedBot } from "../../../knowledge/_seed.int";
import { POST } from "./route";

// The real queue: pg-boss working `knowledge.extract` and `knowledge.ingest`, the real extraction child and the
// real route. Only the embeddings service is replaced, and the child is observed from outside, to count them.

const hoisted = vi.hoisted(() => ({ running: 0, mostRunning: 0 }));

vi.mock("@/cores/models", async (original) => {
  const real = await original<typeof Models>();
  return {
    ...real,
    embed: async ({ values }: { values: string[] }) => ({ embeddings: values.map(() => Array.from({ length: 1536 }, (_unused, index) => (index === 0 ? 1 : 0))) }),
  };
});

// The extractions are held long enough for every worker of the queue to have polled it, so that two at once is
// what happens whenever the queue allows it, and the count of children running together is exact.
vi.mock("@/cores/knowledge/internal/extract/run", async (original) => {
  const real = await original<{ runChild: (...args: unknown[]) => Promise<unknown> }>();
  return {
    ...real,
    runChild: async (...args: unknown[]) => {
      hoisted.mostRunning = Math.max(hoisted.mostRunning, ++hoisted.running);
      try {
        await new Promise((resolve) => setTimeout(resolve, 2_500));
        return await real.runChild(...args);
      } finally {
        hoisted.running -= 1;
      }
    },
  };
});

vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));
// Every request is a different user: the per-user place is not what is tried here.
vi.mock("../../../_auth/access", () => ({
  requireScope: async () => ({ scope: { kind: "admin", userId: randomUUID() } satisfies Scope }),
}));

const ORIGIN = "http://localhost:3000";
const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 4 });
const admin: Scope = { kind: "admin", userId: randomUUID() };
const pdf = readFileSync(fileURLToPath(new URL("../../../../../cores/knowledge/fixtures/normal.pdf", import.meta.url)));

beforeAll(async () => {
  await runMigrations(url);
  registerJob(extractJob.name, (data) => extractQueued(data), extractJob.options);
  registerJob(ingestJob.name, (data) => ingest(data), ingestJob.options);
  await startWorker({ url, db });
});
afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

async function upload(botId: string, name: string): Promise<Response> {
  const data = new FormData();
  data.append("file", new File([pdf], name, { type: "application/pdf" }));
  const encoded = new Response(data);
  const body = await encoded.arrayBuffer();
  const headers = { "content-type": encoded.headers.get("content-type") ?? "", origin: ORIGIN, "content-length": String(body.byteLength) };
  return POST(new Request(`${ORIGIN}/api/knowledge/documents?bot=${botId}`, { method: "POST", headers, body }));
}

describe("the extraction queue", () => {
  it("takes five PDFs sent at once without refusing any, shows them queued, reads at most two at a time and ends with all of them ready", { timeout: 120_000 }, async () => {
    const { botId } = await seedBot(admin);
    const responses = await Promise.all(Array.from({ length: 5 }, (_unused, index) => upload(botId, `manual-${index}.pdf`)));
    expect(responses.map((response) => [response.status, response.headers.get("location")])).toEqual(
      Array.from({ length: 5 }, () => [303, `/knowledge?bot=${botId}`]),
    );

    // Accepted and listed at once; the queue has not had time to read them.
    const waiting = await documentsOf(admin, botId);
    expect(waiting).toHaveLength(5);
    expect(waiting.filter((d) => d.status === "queued").length).toBeGreaterThanOrEqual(3);

    const deadline = Date.now() + 100_000;
    let documents = waiting;
    while (documents.some((d) => d.status !== "ready") && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      documents = await documentsOf(admin, botId);
    }
    expect(documents.map((d) => d.status)).toEqual(Array.from({ length: 5 }, () => "ready"));
    expect(documents.every((d) => d.pages === 3 && d.chunks > 0)).toBe(true);
    expect(hoisted.mostRunning).toBe(2);
    // Only this test's files: other files of the run share the database and may have left theirs.
    expect([...(await db.execute(sql`select 1 from kno_uploads where document_id in (select id from kno_documents where bot_id = ${botId})`))]).toEqual([]);
  });
});
