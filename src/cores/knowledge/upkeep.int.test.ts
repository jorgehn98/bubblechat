import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import { NotFoundError, type AdminScope } from "@/platform/domain";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import {
  addText,
  countOutdatedEmbeddings,
  getDocument,
  getOverview,
  ingest,
  ingestJob,
  requeueOutdatedEmbeddings,
  requeueStuck,
  search,
} from "./index";
import { INGEST_ATTEMPTS } from "./internal/ingest";
import { startFakeEmbeddings, type FakeEmbeddings } from "./internal/test-kit";

// The operation sweep and the reindex (KNO-D11, KNO-D12), with a real send-only queue: what is asserted is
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
const OLD_MODEL = "vendor/old-embedding";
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

/** As if the document had been embedded with another model. */
async function makeOutdated(id: string): Promise<void> {
  await db.execute(sql`update kno_chunks set embedding_model = ${OLD_MODEL} where document_id = ${id}`);
  await db.execute(sql`update kno_documents set embedding_model = ${OLD_MODEL} where id = ${id}`);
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

describe("reindex of documents of another embedding model", () => {
  it("counts documents, chunks and estimated tokens of what a requeue would take, without writing", async () => {
    const botId = await seedBot();
    const otherBot = await seedBot();
    await ready(botId, "current");
    const oldModel = await ready(botId, "oldies");
    const oldDimensions = await ready(botId, "narrow");
    const failedReindex = await ready(botId, "broken");
    const waiting = await processing(botId, "waiting");
    const replaced = await ready(botId, "replaced");
    const elsewhere = await ready(otherBot, "abroad");
    await makeOutdated(oldModel);
    await db.execute(sql`update kno_documents set embedding_dimensions = 768 where id = ${oldDimensions}`);
    await makeOutdated(failedReindex);
    await db.execute(sql`update kno_documents set status = 'failed', error_code = 'models.call_failed' where id = ${failedReindex}`);
    await makeOutdated(replaced);
    await addText(admin, { botId, name: "replaced", text: FAQ });
    await makeOutdated(elsewhere);
    await db.execute(sql`update kno_documents set characters = 4000 where id in (${oldModel}, ${oldDimensions}, ${failedReindex}, ${elsewhere})`);
    const before = await rows(sql`select id, status, updated_at from kno_documents order by id`);

    // Each has one chunk and a 6-character name: (4000 + 6 + 3) characters / 4 per document, rounded up once.
    expect(await countOutdatedEmbeddings({ botId })).toEqual({ documents: 3, chunks: 3, estimatedTokens: 3007 });
    expect(await countOutdatedEmbeddings()).toEqual({ documents: 4, chunks: 4, estimatedTokens: 4009 });
    expect(await countOutdatedEmbeddings({ botId: randomUUID() })).toEqual({ documents: 0, chunks: 0, estimatedTokens: 0 });
    expect(await rows(sql`select id, status, updated_at from kno_documents order by id`)).toEqual(before);
    expect(await stateOf(waiting)).toMatchObject({ status: "processing" });
  });

  it("queues only the outdated documents of the bot asked for, and skips one with a version waiting", async () => {
    const botId = await seedBot();
    const otherBot = await seedBot();
    const current = await ready(botId, "current");
    const old = await ready(botId, "old");
    const broken = await ready(botId, "broken");
    const replaced = await ready(botId, "replaced");
    const elsewhere = await ready(otherBot, "elsewhere");
    for (const id of [old, broken, replaced, elsewhere]) await makeOutdated(id);
    await db.execute(sql`update kno_documents set status = 'failed', error_code = 'models.call_failed', ingest_attempts = ${INGEST_ATTEMPTS} where id = ${broken}`);
    await addText(admin, { botId, name: "replaced", text: FAQ });
    await clearJobs();

    expect(await requeueOutdatedEmbeddings({ botId })).toEqual({ documents: 2, queued: 2 });

    expect(await queued()).toEqual(sorted([old, broken]));
    expect(await stateOf(old)).toEqual({ status: "processing", error_code: null, ingest_attempts: 0, fresh: true });
    expect(await stateOf(broken)).toEqual({ status: "processing", error_code: null, ingest_attempts: 0, fresh: true });
    expect(await stateOf(current)).toMatchObject({ status: "ready" });
    expect(await stateOf(replaced)).toMatchObject({ status: "ready" });
    expect(await stateOf(elsewhere)).toMatchObject({ status: "ready" });

    await clearJobs();
    expect(await requeueOutdatedEmbeddings()).toEqual({ documents: 1, queued: 1 });
    expect(await queued()).toEqual([elsewhere]);
  });

  it("queues a document once when two reindexes run at the same time", async () => {
    const bots = [await seedBot(), await seedBot()];
    const ids: string[] = [];
    for (const botId of bots) for (let index = 0; index < 3; index++) ids.push(await ready(botId, `old ${index}`));
    for (const id of ids) await makeOutdated(id);
    await clearJobs();

    const [first, second] = await Promise.all([requeueOutdatedEmbeddings(), requeueOutdatedEmbeddings()]);

    expect(first.documents + second.documents).toBe(ids.length);
    expect(first.queued + second.queued).toBe(ids.length);
    expect(await queued()).toEqual(sorted(ids));
  });

  it("re-embeds from the stored text and leaves only chunks of the current model", async () => {
    const botId = await seedBot();
    const paragraphs = Array.from({ length: 12 }, (_unused, index) => `Paragraph ${index}: ${`warranty detail${index} for the appliance `.repeat(10)}`);
    const id = await ready(botId, "manual", `# Warranty\n\n${paragraphs.join("\n\n")}`);
    const chunksOf = () =>
      rows<{ position: number; content: string; embedding_model: string }>(sql`select position, content, embedding_model from kno_chunks where document_id = ${id} order by position, id`);
    const original = await chunksOf();
    expect(original.length).toBeGreaterThan(1);
    await makeOutdated(id);
    expect(await search(botId, "warranty appliance")).toEqual([]);

    await requeueOutdatedEmbeddings();
    // While it waits it answers nothing and takes no room in the bot's totals.
    expect(await search(botId, "warranty appliance")).toEqual([]);
    expect(await getDocument(admin, id)).toMatchObject({ status: "processing", chunks: 0 });
    expect(await getOverview(admin, botId)).toMatchObject({ chunks: 0, inUse: false });
    await ingest({ documentId: id });

    expect(await getDocument(admin, id)).toMatchObject({ status: "ready", chunks: original.length, embeddingModel: "qwen/qwen3-embedding-8b", embeddingDimensions: 1536 });
    expect(await chunksOf()).toEqual(original);
    expect((await search(botId, "warranty appliance")).length).toBeGreaterThan(0);
    expect(await countOutdatedEmbeddings()).toEqual({ documents: 0, chunks: 0, estimatedTokens: 0 });
  });

  it("leaves a document it could not queue processing, for the sweep to take", async () => {
    const botId = await seedBot();
    const id = await ready(botId, "old");
    await makeOutdated(id);
    await clearJobs();

    await stopWorker({ timeoutMs: 5_000 });
    try {
      expect(await requeueOutdatedEmbeddings()).toEqual({ documents: 1, queued: 0 });
    } finally {
      await startQueue();
    }
    await age(id, 45);
    expect(await requeueStuck()).toEqual({ requeued: 1, failed: 0 });
    expect(await queued()).toEqual([id]);
  });

  it("refuses a bot id that is not one, instead of reporting nothing to do", async () => {
    await expect(countOutdatedEmbeddings({ botId: "my-bot" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(requeueOutdatedEmbeddings({ botId: "my-bot" })).rejects.toBeInstanceOf(NotFoundError);
  });
});
