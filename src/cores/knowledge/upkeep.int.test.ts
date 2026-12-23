import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import { auditFor } from "@/platform/audit";
import { ForbiddenError, NotFoundError, type AdminScope } from "@/platform/domain";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import {
  addFile,
  addText,
  agentStatus,
  countOutdatedEmbeddings,
  searchModels,
  setEmbeddingSettings,
  setRerankSettings,
  deleteDocument,
  extractJob,
  getDocument,
  getOverview,
  ingest,
  ingestJob,
  listDocuments,
  requeueOutdatedEmbeddings,
  requeueStuck,
  retryDocument,
  search,
} from "./index";
import { INGEST_ATTEMPTS } from "./internal/ingest";
import { EMBEDDING_MODEL } from "./internal/limits";
import { PREFLIGHT_TEXT } from "./internal/settings";
import { lockBot } from "./internal/store";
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
  registerJob(extractJob.name, async () => {}, extractJob.options);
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
  fake.delayMs = 0;
  fake.dimensionsOverride = undefined;
  await db.execute(sql`delete from kno_documents`);
  await db.execute(sql`delete from pgboss.job where name in (${ingestJob.name}, ${extractJob.name})`);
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
const clearJobs = () => db.execute(sql`delete from pgboss.job where name in (${ingestJob.name}, ${extractJob.name})`);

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

const reindexEvents = async () => (await rows(sql`select data from plt_events where code = 'knowledge.reindex_queued' order by id`)).map((row) => row.data);

const embeddingCalls = (botId: string) =>
  rows<{ outcome: string; error_code: string | null; model_requested: string }>(sql`
    select outcome, error_code, model_requested from mdl_calls where bot_id = ${botId} and purpose = 'embedding' order by at`);
const auditOf = async (botId: string, action: string) =>
  (await auditFor({ type: "bot", id: botId }, { limit: 50 })).items.filter((entry) => entry.change.action === action).toReversed();

/** The documents a search answered from. */
const from = (hits: { documentId: string }[]) => new Set(hits.map((hit) => hit.documentId));

const failedEvents = (id: string) => rows(sql`select data from plt_events where code = 'knowledge.ingest_failed' and subject_id = ${id}`);

describe("the bot's lock", () => {
  it("is the same for a bot id typed in either case", async () => {
    const botId = randomUUID();
    await db.transaction(async (first) => {
      await lockBot(first, botId.toUpperCase());
      const second = db.transaction(async (tx) => {
        await tx.execute(sql`set local lock_timeout = '200ms'`);
        await lockBot(tx, botId);
      });
      // lock_not_available: it had to wait for the first.
      await expect(second).rejects.toMatchObject({ cause: { code: "55P03" } });
    });
  });
});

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
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await requeueStuck()).toEqual({ requeued: 1, failed: 1 });

    expect(warn.mock.calls).toEqual([["Knowledge sweep: requeued=1 failed=1"]]);
    expect(await queued()).toEqual([lost]);
    expect(await stateOf(lost)).toEqual({ status: "processing", error_code: null, ingest_attempts: INGEST_ATTEMPTS - 1, fresh: true });
    expect(await stateOf(spent)).toMatchObject({ status: "failed", error_code: "stuck" });
    expect(await failedEvents(spent)).toEqual([{ data: { botId, errorCode: "stuck" } }]);
    expect(await stateOf(recent)).toMatchObject({ status: "processing", fresh: false });
    expect(await stateOf(recentSpent)).toMatchObject({ status: "processing", error_code: null });
    expect(await stateOf(done)).toMatchObject({ status: "ready", fresh: false });
    expect(await stateOf(failed)).toMatchObject({ status: "failed", error_code: "ingest_failed", fresh: false });
    // What was queued again is not stuck any more, and a sweep with nothing to do says nothing.
    expect(await requeueStuck()).toEqual({ requeued: 0, failed: 0 });
    expect(await queued()).toEqual([lost]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("takes a queued file that lost its job the same way: its extraction is queued again, or it fails as unreadable and drops its bytes", async () => {
    const botId = await seedBot();
    const pdf = new Uint8Array(readFileSync(fileURLToPath(new URL("./fixtures/normal.pdf", import.meta.url))));
    const queuedFile = async (name: string) => (await addFile(admin, { botId, file: { name, bytes: pdf } })).id;
    const waiting = await queuedFile("waiting.pdf");
    const lost = await queuedFile("lost.pdf");
    const spent = await queuedFile("spent.pdf");
    await age(waiting, 29);
    await age(lost, 31);
    await age(spent, 31, INGEST_ATTEMPTS);
    await clearJobs();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await requeueStuck()).toEqual({ requeued: 1, failed: 1 });

    warn.mockRestore();
    const jobs = await rows<{ id: string }>(sql`select data->>'documentId' as id from pgboss.job where name = ${extractJob.name}`);
    expect(jobs).toEqual([{ id: lost }]);
    expect(await stateOf(lost)).toMatchObject({ status: "queued", error_code: null, fresh: true });
    expect(await stateOf(waiting)).toMatchObject({ status: "queued", fresh: false });
    // Nothing to retry (there is no text): the reason says to upload it again.
    expect(await stateOf(spent)).toMatchObject({ status: "failed", error_code: "extraction_failed" });
    expect(await rows(sql`select document_id from kno_uploads order by document_id`)).toHaveLength(2);
    expect(await rows(sql`select 1 from kno_uploads where document_id = ${spent}`)).toEqual([]);
  });

  it("fails a file and drops its bytes together: if the bytes cannot go, the file stays queued for the next sweep", async () => {
    const botId = await seedBot();
    const pdf = new Uint8Array(readFileSync(fileURLToPath(new URL("./fixtures/normal.pdf", import.meta.url))));
    const { id } = await addFile(admin, { botId, file: { name: "cut.pdf", bytes: pdf } });
    await age(id, 31, INGEST_ATTEMPTS);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await db.execute(sql.raw(`create function kno_test_cut() returns trigger language plpgsql as $$ begin raise exception 'cut'; end $$`));
    await db.execute(sql.raw("create trigger kno_test_cut before delete on kno_uploads for each row execute function kno_test_cut()"));
    try {
      await expect(requeueStuck()).rejects.toMatchObject({ cause: { code: "P0001" } });
    } finally {
      await db.execute(sql.raw("drop trigger kno_test_cut on kno_uploads"));
      await db.execute(sql.raw("drop function kno_test_cut()"));
    }
    expect(await stateOf(id)).toMatchObject({ status: "queued", error_code: null });
    expect(await failedEvents(id)).toEqual([]);

    await age(id, 31, INGEST_ATTEMPTS);
    expect(await requeueStuck()).toEqual({ requeued: 0, failed: 1 });
    warn.mockRestore();
    expect(await stateOf(id)).toMatchObject({ status: "failed", error_code: "extraction_failed" });
    expect(await rows(sql`select 1 from kno_uploads where document_id = ${id}`)).toEqual([]);
    expect(await failedEvents(id)).toEqual([{ data: { botId, errorCode: "extraction_failed" } }]);
  });

  it("does not queue a second extraction for a file that is only waiting its turn, however many sweeps pass", async () => {
    const botId = await seedBot();
    const pdf = new Uint8Array(readFileSync(fileURLToPath(new URL("./fixtures/normal.pdf", import.meta.url))));
    const { id } = await addFile(admin, { botId, file: { name: "waiting.pdf", bytes: pdf } });
    const jobsOf = async () => (await rows(sql`select 1 from pgboss.job where name = ${extractJob.name} and data->>'documentId' = ${id}`)).length;
    expect(await jobsOf()).toBe(1);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    for (let sweep = 0; sweep < 2; sweep++) {
      await age(id, 45);
      expect(await requeueStuck()).toEqual({ requeued: 0, failed: 0 });
    }

    error.mockRestore();
    expect(await jobsOf()).toBe(1);
    expect(await stateOf(id)).toMatchObject({ status: "queued", error_code: null });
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
  it("shows in the reads that a ready document of another model needs a reindex, while it keeps the knowledge in use by its words", async () => {
    const botId = await seedBot();
    const current = await ready(botId, "current");
    const old = await ready(botId, "old");
    const narrow = await ready(botId, "narrow");
    const replaced = await ready(botId, "replaced");
    await makeOutdated(old);
    await db.execute(sql`update kno_documents set embedding_dimensions = 768 where id = ${narrow}`);
    await makeOutdated(replaced);
    await addText(admin, { botId, name: "replaced", text: FAQ });

    const listed = new Map((await listDocuments(admin, { botId, limit: 10 })).items.map((doc) => [doc.id, doc]));
    expect([current, old, narrow, replaced].map((id) => [listed.get(id)?.status, listed.get(id)?.outdated])).toEqual([
      ["ready", false],
      ["ready", true],
      ["ready", true],
      // Its new version is the one that will answer: it is not said to need a reindex too.
      ["replacing", false],
    ]);
    expect(await getDocument(admin, old)).toMatchObject({ status: "ready", outdated: true });
    expect(await getOverview(admin, botId)).toMatchObject({ outdated: 2, inUse: true });

    await db.execute(sql`delete from kno_documents where id = ${current}`);
    // Only documents of another model are left: they answer to their words alone (KNO-D12), and the screen says why.
    expect(await getOverview(admin, botId)).toMatchObject({ outdated: 2, inUse: true });

    await requeueOutdatedEmbeddings({ botId });
    expect(await getOverview(admin, botId)).toMatchObject({ outdated: 0 });
    expect((await getDocument(admin, old))?.outdated).toBe(false);
  });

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
    expect(await countOutdatedEmbeddings({ botId })).toEqual({ documents: 3, chunks: 3, estimatedTokens: 3007, skipped: 1 });
    expect(await countOutdatedEmbeddings()).toEqual({ documents: 4, chunks: 4, estimatedTokens: 4009, skipped: 1 });
    expect(await countOutdatedEmbeddings({ botId: randomUUID() })).toEqual({ documents: 0, chunks: 0, estimatedTokens: 0, skipped: 0 });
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

    const before = (await reindexEvents()).length;

    expect(await requeueOutdatedEmbeddings({ botId })).toEqual({ documents: 2, queued: 2, skipped: 1 });

    expect(await queued()).toEqual(sorted([old, broken]));
    expect(await stateOf(old)).toEqual({ status: "processing", error_code: null, ingest_attempts: 0, fresh: true });
    expect(await stateOf(broken)).toEqual({ status: "processing", error_code: null, ingest_attempts: 0, fresh: true });
    expect(await stateOf(current)).toMatchObject({ status: "ready" });
    expect(await stateOf(replaced)).toMatchObject({ status: "ready" });
    expect(await stateOf(elsewhere)).toMatchObject({ status: "ready" });

    await clearJobs();
    expect(await requeueOutdatedEmbeddings()).toEqual({ documents: 1, queued: 1, skipped: 1 });
    expect(await queued()).toEqual([elsewhere]);
    // Each run that queued something leaves its counts; one with nothing left to take leaves nothing.
    expect(await requeueOutdatedEmbeddings()).toEqual({ documents: 0, queued: 0, skipped: 1 });
    expect((await reindexEvents()).slice(before)).toEqual([
      { documents: 2, queued: 2, skipped: 1 },
      { documents: 1, queued: 1, skipped: 1 },
    ]);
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
    // No vector of the bot's space, but its words still find it, any of them: keywords answer until the reindex is done (KNO-D12).
    expect((await search(botId, "warranty appliance")).length).toBeGreaterThan(0);
    expect((await search(botId, "warranty appliance zebra")).length).toBeGreaterThan(0);
    expect(await search(botId, "zebra giraffe")).toEqual([]);

    await requeueOutdatedEmbeddings();
    // While it waits it answers by keyword only: the bot's totals count the old chunks search still reads, the document
    // itself shows none of its own until the new ones replace them.
    expect((await search(botId, "warranty appliance")).length).toBeGreaterThan(0);
    expect(await getDocument(admin, id)).toMatchObject({ status: "processing", chunks: 0 });
    expect(await getOverview(admin, botId)).toMatchObject({ chunks: original.length, inUse: true });
    await ingest({ documentId: id });

    expect(await getDocument(admin, id)).toMatchObject({ status: "ready", chunks: original.length, embeddingModel: "qwen/qwen3-embedding-8b", embeddingDimensions: 1536 });
    expect(await chunksOf()).toEqual(original);
    expect((await search(botId, "warranty appliance")).length).toBeGreaterThan(0);
    expect(await countOutdatedEmbeddings()).toEqual({ documents: 0, chunks: 0, estimatedTokens: 0, skipped: 0 });
  });

  it("leaves a document it could not queue processing, for the sweep to take", async () => {
    const botId = await seedBot();
    const id = await ready(botId, "old");
    await makeOutdated(id);
    await clearJobs();

    await stopWorker({ timeoutMs: 5_000 });
    try {
      expect(await requeueOutdatedEmbeddings()).toEqual({ documents: 1, queued: 0, skipped: 0 });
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

const NEWER = "Returns are now accepted within sixty days, and the postage label is prepaid by the shop for every faulty product.";

/** A document that was ready, then sent back through the ingest by a reindex. */
async function reindexing(botId: string): Promise<string> {
  const id = await ready(botId, "Policy.txt");
  await makeOutdated(id);
  await requeueOutdatedEmbeddings({ botId });
  return id;
}

/** The ingest of `id` fails for good, as with a model that refuses the request. */
async function failIngest(id: string): Promise<void> {
  fake.mode = 400;
  await ingest({ documentId: id });
  fake.mode = "ok";
}

const upload = async (botId: string) => (await addText(admin, { botId, name: "policy.TXT", text: NEWER })).id;

const listed = async (botId: string) => (await listDocuments(admin, { botId, limit: 10 })).items.map((d) => [d.id, d.status]);

const chunkOwners = (botId: string) =>
  rows<{ document_id: string; embedding_model: string }>(sql`select distinct document_id, embedding_model from kno_chunks where bot_id = ${botId}`);

describe("a bot's embedding model (KNO-D6)", () => {
  const NEW_MODEL = "openai/text-embedding-3-small";

  it("tests the new settings before saving, and refuses a model or provider that fails or gives another size", async () => {
    const botId = await seedBot();
    const change = { botId, model: NEW_MODEL, provider: " OpenAI ", providerOnly: true };

    fake.mode = 500;
    await expect(setEmbeddingSettings(admin, change)).rejects.toMatchObject({ fields: { model: "preflight_failed" } });
    expect(fake.requests.at(-1)).toEqual({ model: NEW_MODEL, input: [PREFLIGHT_TEXT], dimensions: 1536, provider: { data_collection: "deny", only: ["openai"] } });
    fake.mode = "ok";
    fake.dimensionsOverride = 3072;
    await expect(setEmbeddingSettings(admin, change)).rejects.toMatchObject({ fields: { model: "dimensions_mismatch" } });
    // Each test is a call like any other, with its cost (MDL-D10).
    expect(await embeddingCalls(botId)).toEqual([
      { outcome: "failed", error_code: "http_500", model_requested: NEW_MODEL },
      { outcome: "failed", error_code: "dimensions_mismatch", model_requested: NEW_MODEL },
    ]);
    expect(await searchModels(admin, botId)).toMatchObject({ embeddingModel: EMBEDDING_MODEL, embeddingProvider: null, embeddingProviderOnly: false });
    expect(await auditOf(botId, "knowledge.set_embedding")).toEqual([]);

    fake.dimensionsOverride = undefined;
    // A bot without documents has nothing to embed again, so there is nothing to confirm.
    expect(await setEmbeddingSettings(admin, change)).toEqual({ status: "saved", reindex: { documents: 0, queued: 0 } });
    expect(await searchModels(admin, botId)).toMatchObject({ embeddingModel: NEW_MODEL, embeddingProvider: "openai", embeddingProviderOnly: true });
    expect(await setEmbeddingSettings(admin, change)).toEqual({ status: "unchanged" });
    expect(await embeddingCalls(botId)).toHaveLength(3);
  });

  it("asks to confirm with an estimate when the model changes, then reindexes only that bot's documents with it", async () => {
    const botId = await seedBot();
    const [one, two] = [await ready(botId, "one"), await ready(botId, "two")];
    const elsewhere = await ready(await seedBot(), "other");
    await clearJobs();

    const asked = await setEmbeddingSettings(admin, { botId, model: NEW_MODEL, provider: null, providerOnly: false });
    // Two documents of 129 characters in one chunk each, named with 3: ceil((2 × 129 + 2 × (3 + 3)) / 4) tokens, at the
    // test call's price (0.000001 credits for 10 tokens).
    expect(asked).toEqual({
      status: "confirm",
      model: NEW_MODEL,
      confirm: `${NEW_MODEL}||prefer`,
      estimate: { documents: 2, chunks: 2, estimatedTokens: 68, skipped: 0, estimatedUsd: "0.0000068" },
    });
    expect(await searchModels(admin, botId)).toMatchObject({ embeddingModel: EMBEDDING_MODEL });
    expect(await queued()).toEqual([]);

    // The provider changed after the estimate: those settings are tested and estimated again, nothing is saved.
    const tests = fake.requests.length;
    expect(await setEmbeddingSettings(admin, { botId, model: NEW_MODEL, provider: "openai", providerOnly: false, confirm: `${NEW_MODEL}||prefer` })).toMatchObject({
      status: "confirm",
      confirm: `${NEW_MODEL}|openai|prefer`,
    });
    expect(fake.requests.length).toBe(tests + 1);

    // Confirming the settings that were estimated saves them without a second test call.
    expect(await setEmbeddingSettings(admin, { botId, model: NEW_MODEL, provider: null, providerOnly: false, confirm: `${NEW_MODEL}||prefer` })).toEqual({
      status: "saved",
      reindex: { documents: 2, queued: 2 },
    });
    expect(fake.requests.length).toBe(tests + 1);
    expect(await queued()).toEqual(sorted([one, two]));
    expect((await auditOf(botId, "knowledge.set_embedding")).map((row) => row.change)).toEqual([{ action: "knowledge.set_embedding", fields: ["embeddingModel"] }]);
    // While the vectors are made again, the words of the documents keep answering.
    expect((await search(botId, "returns receipt")).length).toBeGreaterThan(0);

    fake.requests.length = 0;
    for (const id of [one, two]) await ingest({ documentId: id });
    expect(fake.requests.map((request) => request.model)).toEqual([NEW_MODEL, NEW_MODEL]);
    expect(await getDocument(admin, one)).toMatchObject({ status: "ready", embeddingModel: NEW_MODEL, embeddingDimensions: 1536, outdated: false });
    expect(await getOverview(admin, botId)).toMatchObject({ outdated: 0, inUse: true });
    expect(await getDocument(admin, elsewhere)).toMatchObject({ status: "ready", embeddingModel: EMBEDDING_MODEL, outdated: false });

    fake.requests.length = 0;
    expect((await search(botId, "returns receipt zebra")).length).toBeGreaterThan(0);
    // The query is no longer a Qwen3 one: no instruction before it.
    expect(fake.requests[0]).toMatchObject({ model: NEW_MODEL, input: ["returns receipt zebra"] });
  });

  it("keeps the knowledge offered while a change of model reindexes every document, and answers a question by its words", async () => {
    // Another bot already has chunks of the new model, with the same text: the check of the model is this bot's alone.
    const other = await seedBot();
    expect(await setEmbeddingSettings(admin, { botId: other, model: NEW_MODEL, provider: null, providerOnly: false })).toMatchObject({ status: "saved" });
    const theirs = await ready(other, "returns");
    const botId = await seedBot();
    const id = await ready(botId, "returns");
    await clearJobs();
    const change = { botId, model: NEW_MODEL, provider: null, providerOnly: false };
    const asked = await setEmbeddingSettings(admin, change);
    expect(asked.status).toBe("confirm");
    expect(await setEmbeddingSettings(admin, { ...change, confirm: `${NEW_MODEL}||prefer` })).toEqual({ status: "saved", reindex: { documents: 1, queued: 1 } });

    // Every document of the bot is processing, and the old chunks are all it has: the agent still gets the tool.
    expect(await getDocument(admin, id)).toMatchObject({ status: "processing" });
    expect(await agentStatus(botId)).toEqual({ enabled: true, inUse: true });
    expect(await getOverview(admin, botId)).toMatchObject({ inUse: true });
    fake.requests.length = 0;
    // A question as a visitor asks it: no chunk has all its words, so it answers through any of them.
    const hits = await search(botId, "How many days do I have to send back a parcel?");
    expect(hits[0]?.content).toContain("thirty days");
    expect(hits.map((hit) => hit.documentId)).not.toContain(theirs);
    // No chunk of the new model to compare a vector with: the question is not embedded, and nothing is degraded.
    expect(fake.requests).toEqual([]);
    expect(await rows(sql`select 1 from plt_events where code = 'knowledge.search_degraded' and subject_id = ${botId}`)).toEqual([]);

    await ingest({ documentId: id });
    fake.requests.length = 0;
    expect((await search(botId, "returns receipt"))[0]?.content).toContain("thirty days");
    expect(fake.requests.map((request) => request.model)).toEqual([NEW_MODEL]);
  });

  it("embeds the question once part of the bot is reindexed: the new documents answer by meaning, the waiting ones to all their words", async () => {
    const SHIPPING = "Parcels leave the warehouse within two working days and arrive by courier in three more. Tracking comes by email.";
    const botId = await seedBot();
    const [done, waiting] = [await ready(botId, "returns"), await ready(botId, "shipping", SHIPPING)];
    await clearJobs();
    expect(await setEmbeddingSettings(admin, { botId, model: NEW_MODEL, provider: null, providerOnly: false, confirm: `${NEW_MODEL}||prefer` })).toEqual({
      status: "saved",
      reindex: { documents: 2, queued: 2 },
    });
    await ingest({ documentId: done });
    expect(await getDocument(admin, waiting)).toMatchObject({ status: "processing" });

    fake.requests.length = 0;
    // A word no chunk has ("zebra"): only a vector of the new model finds the returns, and nothing finds the shipping.
    expect(from(await search(botId, "returns receipt zebra"))).toEqual(new Set([done]));
    expect(fake.requests.map((request) => request.model)).toEqual([NEW_MODEL]);
    expect(from(await search(botId, "parcels courier zebra")).has(waiting)).toBe(false);
    // Every word of the query in one of its chunks: the strict text branch finds the waiting document.
    expect(from(await search(botId, "parcels courier tracking")).has(waiting)).toBe(true);
  });

  it("sends through the reindex, on a save that changes nothing, the documents a save left of another model", async () => {
    const botId = await seedBot();
    const [one, two] = [await ready(botId, "one"), await ready(botId, "two")];
    // As if a save had committed the model and its reindex had then failed: the documents are still ready with the old one.
    await db.execute(sql`insert into kno_settings (bot_id, embedding_model) values (${botId}, ${NEW_MODEL})`);
    await clearJobs();
    const tests = fake.requests.length;

    const again = { botId, model: NEW_MODEL, provider: null, providerOnly: false };
    expect(await setEmbeddingSettings(admin, again)).toEqual({ status: "unchanged", reindex: { documents: 2, queued: 2 } });
    expect(await queued()).toEqual(sorted([one, two]));
    // Nothing to test: the settings are the saved ones. And once they are processing, a third save takes none.
    expect(fake.requests.length).toBe(tests);
    expect(await setEmbeddingSettings(admin, again)).toEqual({ status: "unchanged" });
    expect(await queued()).toEqual(sorted([one, two]));
  });

  it("stores the default model as no setting, so the bot follows the instance's default", async () => {
    const botId = await seedBot();
    const storedModel = async () => (await rows<{ embedding_model: string | null }>(sql`select embedding_model from kno_settings where bot_id = ${botId}`))[0]?.embedding_model;
    const change = (model: string) => setEmbeddingSettings(admin, { botId, model, provider: null, providerOnly: false });

    expect(await change(NEW_MODEL)).toMatchObject({ status: "saved" });
    expect(await storedModel()).toBe(NEW_MODEL);
    expect(await change(EMBEDDING_MODEL)).toMatchObject({ status: "saved" });
    expect(await storedModel()).toBeNull();
    expect(await searchModels(admin, botId)).toMatchObject({ embeddingModel: EMBEDDING_MODEL });
    expect(await change(EMBEDDING_MODEL)).toEqual({ status: "unchanged" });

    expect((await auditOf(botId, "knowledge.set_embedding")).map((entry) => entry.change.fields)).toEqual([["embeddingModel"], ["embeddingModel"]]);
  });

  it("clears, by migration, only the model of rows that name the default, keeping their provider", async () => {
    const [pinned, other, plain] = [await seedBot(), await seedBot(), await seedBot()];
    await db.execute(sql`insert into kno_settings (bot_id, embedding_model, embedding_provider, embedding_provider_only) values
      (${pinned}, ${EMBEDDING_MODEL}, 'nebius', true), (${other}, ${NEW_MODEL}, null, false), (${plain}, null, 'deepinfra', false)`);
    const migration = readFileSync(fileURLToPath(new URL("../../../drizzle/0040_knowledge_default_embedding_null.sql", import.meta.url)), "utf8");
    await db.execute(sql.raw(migration));
    const settings = await rows(sql`
      select bot_id, embedding_model, embedding_provider, embedding_provider_only from kno_settings where bot_id in (${pinned}, ${other}, ${plain})`);
    expect(new Map(settings.map(({ bot_id, ...rest }) => [bot_id, rest]))).toEqual(
      new Map([
        [pinned, { embedding_model: null, embedding_provider: "nebius", embedding_provider_only: true }],
        [other, { embedding_model: NEW_MODEL, embedding_provider: null, embedding_provider_only: false }],
        [plain, { embedding_model: null, embedding_provider: "deepinfra", embedding_provider_only: false }],
      ]),
    );
    // The literal of the migration is the default it was written for.
    expect(EMBEDDING_MODEL).toBe("qwen/qwen3-embedding-8b");
  });

  it("embeds nothing again when only the provider changes, and the next embeddings pin it", async () => {
    const botId = await seedBot();
    const id = await ready(botId, "one");
    await clearJobs();

    expect(await setEmbeddingSettings(admin, { botId, model: EMBEDDING_MODEL, provider: "nebius", providerOnly: false })).toEqual({ status: "saved" });
    expect(fake.requests.at(-1)?.provider).toEqual({ data_collection: "deny", order: ["nebius"] });
    expect(await queued()).toEqual([]);
    expect(await getDocument(admin, id)).toMatchObject({ status: "ready", outdated: false });

    await ready(botId, "two");
    expect(fake.requests.at(-1)?.provider).toEqual({ data_collection: "deny", order: ["nebius"] });
  });

  it("embeds a document again when the model changed while its vectors were being made, instead of storing them", async () => {
    const botId = await seedBot();
    const id = await processing(botId, "one");
    fake.delayMs = 300;
    const running = ingest({ documentId: id });
    while (fake.requests.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    await db.execute(sql`insert into kno_settings (bot_id, embedding_model) values (${botId}, ${NEW_MODEL})
      on conflict (bot_id) do update set embedding_model = excluded.embedding_model`);
    await running;

    expect(await stateOf(id)).toMatchObject({ status: "processing", ingest_attempts: 0 });
    expect(await rows(sql`select 1 from kno_chunks where document_id = ${id}`)).toEqual([]);
    expect(await queued()).toContain(id);

    fake.delayMs = 0;
    await ingest({ documentId: id });
    expect(await getDocument(admin, id)).toMatchObject({ status: "ready", embeddingModel: NEW_MODEL });
  });

  it("switches the reranker with a model it requires, takes the provider in lowercase and audits field names", async () => {
    const botId = await seedBot();
    await expect(setRerankSettings(admin, { botId, enabled: true, model: "", provider: null, providerOnly: false })).rejects.toMatchObject({ fields: { model: "required" } });
    await expect(setRerankSettings(admin, { botId, enabled: true, model: "rerank me", provider: null, providerOnly: false })).rejects.toMatchObject({ fields: { model: "invalid" } });
    await expect(setRerankSettings(admin, { botId, enabled: true, model: "cohere/rerank-4-fast", provider: "co here", providerOnly: true })).rejects.toMatchObject({ fields: { provider: "invalid" } });

    await setRerankSettings(admin, { botId, enabled: true, model: " cohere/rerank-4-fast ", provider: "Cohere", providerOnly: true });
    expect(await searchModels(admin, botId)).toMatchObject({ rerankEnabled: true, rerankModel: "cohere/rerank-4-fast", rerankProvider: "cohere", rerankProviderOnly: true });
    // Off keeps the model for the next time; without a provider «only» goes too.
    await setRerankSettings(admin, { botId, enabled: false, model: "cohere/rerank-4-fast", provider: null, providerOnly: true });
    expect(await searchModels(admin, botId)).toMatchObject({ rerankEnabled: false, rerankModel: "cohere/rerank-4-fast", rerankProvider: null, rerankProviderOnly: false });
    expect((await auditOf(botId, "knowledge.set_rerank")).map((row) => row.change)).toEqual([
      { action: "knowledge.set_rerank", fields: ["rerankEnabled", "rerankModel", "rerankProvider", "rerankProviderOnly"] },
      { action: "knowledge.set_rerank", fields: ["rerankEnabled", "rerankProvider", "rerankProviderOnly"] },
    ]);
    await expect(db.execute(sql`update kno_settings set rerank_enabled = true, rerank_model = null where bot_id = ${botId}`)).rejects.toThrow(/Failed query/);
  });

  it("is the admin's alone", async () => {
    const botId = await seedBot();
    const client = { kind: "client", userId: randomUUID(), clientId: randomUUID() } as unknown as AdminScope;
    await expect(searchModels(client, botId)).rejects.toThrow(ForbiddenError);
    await expect(setEmbeddingSettings(client, { botId, model: NEW_MODEL, provider: null, providerOnly: false })).rejects.toThrow(ForbiddenError);
    await expect(setRerankSettings(client, { botId, enabled: false, model: null, provider: null, providerOnly: false })).rejects.toThrow(ForbiddenError);
    expect(fake.requests).toEqual([]);
  });
});

describe("an upload with the name of a document that is being reindexed", () => {
  it("waits behind it instead of deleting it, so its text survives a new version that fails", async () => {
    const botId = await seedBot();
    const old = await reindexing(botId);

    const added = await upload(botId);
    expect(await getDocument(admin, added)).toMatchObject({ status: "processing", replacesId: old });
    expect(await listed(botId)).toEqual([[old, "processing"]]);

    await failIngest(added);
    expect(await getDocument(admin, old)).toMatchObject({ status: "processing", preview: FAQ });
    expect((await listed(botId)).toSorted()).toEqual(
      [
        [old, "processing"],
        [added, "failed"],
      ].toSorted(),
    );
  });

  it("shows a failed reindex as processing while the new version is on its way, then leaves only the new one", async () => {
    const botId = await seedBot();
    const old = await reindexing(botId);
    await failIngest(old);

    const added = await upload(botId);

    expect(await getDocument(admin, old)).toMatchObject({ status: "processing", errorCode: null, preview: FAQ });
    expect(await listed(botId)).toEqual([[old, "processing"]]);
    expect(await getOverview(admin, botId)).toMatchObject({ documents: 1, failed: 0 });

    await ingest({ documentId: added });
    expect(await listed(botId)).toEqual([[added, "ready"]]);
    expect(await chunkOwners(botId)).toEqual([{ document_id: added, embedding_model: "qwen/qwen3-embedding-8b" }]);
  });

  it("ends with the new version alone whichever of the two ingests finishes first", async () => {
    const newFirst = await seedBot();
    const old = await reindexing(newFirst);
    const added = await upload(newFirst);
    await ingest({ documentId: added });
    await ingest({ documentId: old }); // its job arrives to find the document gone

    const oldFirst = await seedBot();
    const other = await reindexing(oldFirst);
    const waiting = await upload(oldFirst);
    await ingest({ documentId: other });
    expect(await listed(oldFirst)).toEqual([[other, "replacing"]]);
    await ingest({ documentId: waiting });

    for (const [botId, id] of [
      [newFirst, added],
      [oldFirst, waiting],
    ] as const) {
      expect(await listed(botId)).toEqual([[id, "ready"]]);
      expect(await chunkOwners(botId)).toEqual([{ document_id: id, embedding_model: "qwen/qwen3-embedding-8b" }]);
    }
  });

  it("retries one of the two when both failed, the new version first, and drops only the new one when asked", async () => {
    const botId = await seedBot();
    const old = await reindexing(botId);
    await failIngest(old);
    const added = await upload(botId);
    await failIngest(added);
    await clearJobs();

    await retryDocument(admin, old);
    expect(await queued()).toEqual([added]);
    expect(await stateOf(old)).toMatchObject({ status: "failed" });

    await deleteDocument(admin, added);
    await clearJobs();
    await retryDocument(admin, old);
    expect(await queued()).toEqual([old]);
    await ingest({ documentId: old });
    expect(await listed(botId)).toEqual([[old, "ready"]]);
  });
});
