import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import { type AdminScope } from "@/platform/domain";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import {
  addText,
  ingest,
  ingestJob,
  requeueStuck,
} from "./index";
import { INGEST_ATTEMPTS } from "./internal/ingest";
import { startFakeEmbeddings, type FakeEmbeddings } from "./internal/test-kit";

// The operation sweep (KNO-D11), with a real send-only queue: what is asserted is
// the jobs that reach pg-boss. Embeddings come from a local fake, as in the other tests of the core.

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 4 });
let fake: FakeEmbeddings;

const startQueue = () => startSender({ url });

beforeAll(async () => {
  fake = await startFakeEmbeddings();
  process.env.OPENROUTER_BASE_URL = fake.baseUrl;
  process.env.OPENROUTER_API_KEY = "test-key";
  await runMigrations(url);
  registerJob(ingestJob.name, (data) => ingest(data), ingestJob.options);
  await startQueue();
});

afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  await fake.close();
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

// Both operations act on every document of the instance: start each test from none (the files of a run share a database).
beforeEach(async () => {
  fake.mode = "ok";
  await db.execute(sql`delete from kno_documents`);
  await db.execute(sql`delete from pgboss.job where name = ${ingestJob.name}`);
  fake.requests.length = 0;
});

const admin: AdminScope = { kind: "admin", userId: randomUUID() };
const FAQ = "Returns are accepted within thirty days of delivery. The parcel must be unopened and include the original receipt for the refund.";

async function seedBot(): Promise<string> {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  return (await createBot(admin, { clientId, name: "Bot", systemPrompt: "Help the visitors.", model: "openai/gpt-x" })).id;
}

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db.execute<T>(query))];

/** Drops the jobs queued so far, so that only what the operation under test sends is left. */
const clearJobs = () => db.execute(sql`delete from pgboss.job where name = ${ingestJob.name}`);

/** The document ids of the queued ingest jobs, sorted: a document queued twice appears twice. */
async function queued(): Promise<string[]> {
  const jobs = await rows<{ id: string }>(sql`select data->>'documentId' as id from pgboss.job where name = ${ingestJob.name}`);
  return jobs.map((job) => job.id).toSorted();
}

const sorted = (ids: string[]) => ids.toSorted();

async function processing(botId: string, name: string): Promise<string> {
  return (await addText(admin, { botId, name, text: FAQ })).id;
}

async function ready(botId: string, name: string, text: string = FAQ): Promise<string> {
  const { id } = await addText(admin, { botId, name, text });
  await ingest({ documentId: id });
  return id;
}

const age = (id: string, minutes: number, attempts = 0) =>
  db.execute(sql`update kno_documents set updated_at = now() - make_interval(mins => ${minutes}), ingest_attempts = ${attempts} where id = ${id}`);

async function stateOf(id: string) {
  const [row] = await rows<{ status: string; error_code: string | null; ingest_attempts: number; fresh: boolean }>(sql`
    select status, error_code, ingest_attempts, updated_at > now() - interval '1 minute' as fresh from kno_documents where id = ${id}`);
  return row;
}

const failedEvents = (id: string) => rows(sql`select data from plt_events where code = 'knowledge.ingest_failed' and subject_id = ${id}`);

describe("knowledge.requeue-stuck", () => {
  it("takes only documents that have been processing for over 30 minutes: queued again with attempts left, failed as stuck without", async () => {
    const botId = await seedBot();
    const recent = await processing(botId, "recent");
    const recentSpent = await processing(botId, "recent spent");
    const lost = await processing(botId, "lost");
    const spent = await processing(botId, "spent");
    const done = await ready(botId, "done");
    const failed = await processing(botId, "failed");
    await age(recent, 29);
    await age(recentSpent, 29, INGEST_ATTEMPTS);
    await age(lost, 31, INGEST_ATTEMPTS - 1);
    await age(spent, 31, INGEST_ATTEMPTS);
    await age(done, 600);
    await db.execute(sql`update kno_documents set status = 'failed', error_code = 'ingest_failed' where id = ${failed}`);
    await age(failed, 600);
    await clearJobs();

    expect(await requeueStuck()).toEqual({ requeued: 1, failed: 1 });

    expect(await queued()).toEqual([lost]);
    expect(await stateOf(lost)).toEqual({ status: "processing", error_code: null, ingest_attempts: INGEST_ATTEMPTS - 1, fresh: true });
    expect(await stateOf(spent)).toMatchObject({ status: "failed", error_code: "stuck" });
    expect(await failedEvents(spent)).toEqual([{ data: { botId, errorCode: "stuck" } }]);
    expect(await stateOf(recent)).toMatchObject({ status: "processing", fresh: false });
    expect(await stateOf(recentSpent)).toMatchObject({ status: "processing", error_code: null });
    expect(await stateOf(done)).toMatchObject({ status: "ready", fresh: false });
    expect(await stateOf(failed)).toMatchObject({ status: "failed", error_code: "ingest_failed", fresh: false });
    // What was queued again is not stuck any more.
    expect(await requeueStuck()).toEqual({ requeued: 0, failed: 0 });
    expect(await queued()).toEqual([lost]);
  });

  it("queues each stuck document once when two sweeps run at the same time", async () => {
    const botId = await seedBot();
    const ids: string[] = [];
    for (let index = 0; index < 8; index++) ids.push(await processing(botId, `lost ${index}`));
    for (const id of ids) await age(id, 45);
    await clearJobs();

    const [first, second] = await Promise.all([requeueStuck(), requeueStuck()]);

    expect(first.requeued + second.requeued).toBe(ids.length);
    expect(await queued()).toEqual(sorted(ids));
  });

  it("leaves alone a row that another transaction holds, without waiting for it", async () => {
    const botId = await seedBot();
    const held = await processing(botId, "held");
    const free = await processing(botId, "free");
    await age(held, 45);
    await age(free, 45);
    await clearJobs();

    await db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from kno_documents where id = ${held} for update`);
      expect(await requeueStuck()).toEqual({ requeued: 1, failed: 0 });
    });

    expect(await queued()).toEqual([free]);
  });

  it("counts an attempt from the moment it starts, so a running one is not stuck", async () => {
    const botId = await seedBot();
    const id = await processing(botId, "running");
    await age(id, 45);
    await clearJobs();
    fake.mode = 500;
    await expect(ingest({ documentId: id })).rejects.toThrow("Model call failed");

    expect(await stateOf(id)).toMatchObject({ status: "processing", ingest_attempts: 1, fresh: true });
    expect(await requeueStuck()).toEqual({ requeued: 0, failed: 0 });
  });

  it("does nothing with a job that arrives after the attempts are spent; the sweep then fails the document", async () => {
    const botId = await seedBot();
    const id = await processing(botId, "late");
    await age(id, 45, INGEST_ATTEMPTS);

    await ingest({ documentId: id });

    expect(fake.requests).toHaveLength(0);
    expect(await stateOf(id)).toEqual({ status: "processing", error_code: null, ingest_attempts: INGEST_ATTEMPTS, fresh: false });
    expect(await requeueStuck()).toEqual({ requeued: 0, failed: 1 });
    expect(await stateOf(id)).toMatchObject({ status: "failed", error_code: "stuck" });
  });

  it("keeps a document it could not queue, for the next sweep", async () => {
    const botId = await seedBot();
    const id = await processing(botId, "no queue");
    await age(id, 45);
    await clearJobs();

    await stopWorker({ timeoutMs: 5_000 });
    try {
      expect(await requeueStuck()).toEqual({ requeued: 0, failed: 0 });
    } finally {
      await startQueue();
    }
    expect(await stateOf(id)).toMatchObject({ status: "processing", error_code: null });

    await age(id, 45);
    expect(await requeueStuck()).toEqual({ requeued: 1, failed: 0 });
    expect(await queued()).toEqual([id]);
  });
});
