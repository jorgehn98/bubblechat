import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { closeDb, createDb, runMigrations, type Executor } from "@/platform/db";
import type { AdminScope } from "@/platform/domain";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import { addText, deleteDocument, ingest, ingestJob, requeueOutdatedEmbeddings, vacuumChunks, vacuumChunksJob } from "./index";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "./internal/limits";
import { hybridSearch } from "./internal/search";
import { startFakeEmbeddings, type FakeEmbeddings } from "./internal/test-kit";

// The vacuum of the chunks (KNO-D1): that it repairs a search spoiled by a mass deletion, that the commands
// which delete chunks queue it once per burst, with a real send-only queue, and that a role that may not
// vacuum says so.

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
  registerJob(vacuumChunksJob.name, async () => void (await vacuumChunks()), vacuumChunksJob.options);
  await startQueue();
});

afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  await fake.close();
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

const admin: AdminScope = { kind: "admin", userId: randomUUID() };
const FAQ = "Returns are accepted within thirty days of delivery. The parcel must be unopened and include the original receipt for the refund.";

async function seedBot(): Promise<{ clientId: string; botId: string }> {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "Help the visitors.", model: "openai/gpt-x" })).id;
  return { clientId, botId };
}

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db.execute<T>(query))];

// Vectors that fill the first dimensions only, from a seeded generator: the same data in every run (the graph
// pgvector builds from it still varies, its levels are random).
const USED = 48;
let state = 7;
const random = () => (state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32;
const point = () => Array.from({ length: USED }, () => random() - 0.5);
const near = (vector: number[], noise: number) => vector.map((value) => value + (random() - 0.5) * noise);
const full = (vector: number[]) => [...vector, ...Array<number>(EMBEDDING_DIMENSIONS - vector.length).fill(0)];

/**
 * What a reindex or a replacement leaves behind: for each of 40 live chunks of a bot, 75 near copies that
 * were inserted and then deleted. Returns the bot and questions close to some of the live chunks.
 */
async function churn() {
  const { clientId, botId } = await seedBot();
  const [document] = await rows<{ id: string }>(sql`
    insert into kno_documents (bot_id, client_id, name, name_key, type, characters, text, status, embedding_model, embedding_dimensions)
    values (${botId}, ${clientId}, 'churn', 'churn', 'text', 1, 'x', 'ready', ${EMBEDDING_MODEL}, ${EMBEDDING_DIMENSIONS}) returning id`);
  const insert = async (chunks: { vector: number[]; position: number; content: string }[]) => {
    for (let from = 0; from < chunks.length; from += 200) {
      const values = chunks.slice(from, from + 200).map(
        ({ vector, position, content }) =>
          sql`(${(document as { id: string }).id}, ${botId}, ${position}, ${content}, ${content}, ${EMBEDDING_MODEL}, ${`[${full(vector).join(",")}]`}::halfvec(1536))`,
      );
      await db.execute(sql`insert into kno_chunks (document_id, bot_id, position, content, search_text, embedding_model, embedding) values ${sql.join(values, sql`, `)}`);
    }
  };
  const live = Array.from({ length: 40 }, point);
  await insert(live.flatMap((vector) => Array.from({ length: 75 }, () => ({ vector: near(vector, 0.02), position: 900, content: "old" }))));
  await insert(live.map((vector, index) => ({ vector: near(vector, 0.02), position: index, content: `live ${index}` })));
  await db.execute(sql`delete from kno_chunks where position = 900 and bot_id = ${botId}`);
  return { botId, questions: live.slice(0, 10).map((vector) => full(near(vector, 0.3))) };
}

/**
 * The comparison of search.int.test.ts: how many questions `hybridSearch` answers differently through the
 * HNSW index and by an exact scan. The words match nothing, so the vector branch alone decides.
 */
async function mismatches(botId: string, questions: number[][]): Promise<number> {
  class Rollback extends Error {}
  const answers = async (tx: Executor) => {
    const found: string[] = [];
    for (const vector of questions) found.push((await hybridSearch(tx, { botId, text: "nomatch", vector, model: EMBEDDING_MODEL })).map((hit) => hit.content).join());
    return found;
  };
  let indexed: string[] = [];
  let exact: string[] = [];
  await db
    .transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      await tx.execute(sql`drop index kno_chunks_bot_document_idx`);
      await tx.execute(sql`drop index kno_chunks_bot_model_idx`);
      indexed = await answers(tx);
      await tx.execute(sql`drop index kno_chunks_embedding_hnsw_idx`);
      await tx.execute(sql`set local enable_seqscan = on`);
      exact = await answers(tx);
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
  expect(exact).toHaveLength(questions.length);
  return exact.filter((answer, index) => answer !== indexed[index]).length;
}

describe("knowledge.vacuum-chunks", () => {
  beforeAll(async () => {
    // Autovacuum could clean the table between the deletion and the first comparison.
    await db.execute(sql`alter table kno_chunks set (autovacuum_enabled = false)`);
    await db.execute(sql`delete from kno_chunks`);
    await db.execute(sql`vacuum kno_chunks`);
  });
  // The files of a run share the database: leave the ones that compare searches a graph built afresh. A plain
  // vacuum repairs the graph around thousands of deleted entries but does not rebuild it; VACUUM FULL does, as
  // in plan.int.test.ts.
  afterAll(async () => {
    await db.execute(sql`delete from kno_chunks`);
    await db.execute(sql`alter table kno_chunks reset (autovacuum_enabled)`);
    await db.execute(sql`vacuum full kno_chunks`);
  }, 60_000);

  it("makes the index answer like an exact scan again after a mass deletion", { timeout: 60_000 }, async () => {
    const { botId, questions } = await churn();
    // The problem: measured at 8 to 10 questions of 10 with this data.
    expect(await mismatches(botId, questions)).toBeGreaterThan(0);

    expect(await vacuumChunks()).toEqual({ vacuumed: true });

    expect(await mismatches(botId, questions)).toBe(0);
  });
});

const jobs = () =>
  rows<{ state: string; delayed: boolean }>(sql`
    select state, start_after > created_on + interval '4 minutes' as delayed from pgboss.job where name = ${vacuumChunksJob.name}`);
const forget = () => db.execute(sql`delete from pgboss.job where name = ${vacuumChunksJob.name}`);
const one = [{ state: "created", delayed: true }];

async function ready(botId: string, name: string): Promise<string> {
  const { id } = await addText(admin, { botId, name, text: FAQ });
  await ingest({ documentId: id });
  return id;
}

describe("who queues the vacuum", () => {
  beforeEach(forget);

  it("queues one delayed vacuum for a burst of deletions", async () => {
    const { botId } = await seedBot();
    const [first, second] = [await ready(botId, "a"), await ready(botId, "b")];
    // A first version deletes nothing.
    expect(await jobs()).toEqual([]);

    await deleteDocument(admin, first);
    expect(await jobs()).toEqual(one);
    // The id as a caller may type it.
    await deleteDocument(admin, second.toUpperCase());
    expect(await jobs()).toEqual(one);
    // Audited under the stored id, so it matches the document's other entries.
    expect(await rows(sql`select subject_id from plt_audit_log where action = 'knowledge.delete_document' and lower(subject_id) = ${second}`)).toEqual([{ subject_id: second }]);
    expect(await rows(sql`select 1 from kno_documents where bot_id = ${botId}`)).toEqual([]);
  });

  it("queues it when a new version replaces the old one and when a reindex replaces its chunks", async () => {
    const { botId } = await seedBot();
    await ready(botId, "policy");
    const replacement = await ready(botId, "policy");
    expect(await jobs()).toEqual(one);

    await forget();
    await db.execute(sql`update kno_chunks set embedding_model = 'vendor/old' where document_id = ${replacement}`);
    await db.execute(sql`update kno_documents set embedding_model = 'vendor/old' where id = ${replacement}`);
    await requeueOutdatedEmbeddings({ botId });
    await ingest({ documentId: replacement });
    expect(await jobs()).toEqual(one);
  });

  it("queues nothing for a document that had no chunks", async () => {
    const { botId } = await seedBot();
    const { id } = await addText(admin, { botId, name: "never ingested", text: FAQ });
    await deleteDocument(admin, id);
    expect(await jobs()).toEqual([]);
  });

  it("deletes the document all the same when the vacuum cannot be queued", async () => {
    const { botId } = await seedBot();
    const id = await ready(botId, "a");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await stopWorker({ timeoutMs: 5_000 });
    try {
      await deleteDocument(admin, id);
    } finally {
      await startQueue();
    }
    expect(await rows(sql`select 1 from kno_documents where id = ${id}`)).toEqual([]);
    expect(error.mock.calls).toEqual([["Knowledge vacuum could not be queued: Error"]]);
    error.mockRestore();
  });
});

const skips = async () =>
  (await rows(sql`select level, data from plt_events where code = 'knowledge.vacuum_skipped' order by id`)).map((row) => ({ ...row }));

describe("a role that may not vacuum the table", () => {
  const skipped = { level: "warn", data: { errorCode: "not_permitted" } };
  beforeEach(() => db.execute(sql`delete from plt_events where code = 'knowledge.vacuum_skipped'`));

  it("records a warning instead of running a vacuum that Postgres would skip in silence", async () => {
    // The database answers that the role has no permission; nothing else may be asked of it.
    const execute = vi.fn<() => Promise<unknown>>().mockResolvedValue([{ allowed: false }]);

    expect(await vacuumChunks({ execute } as unknown as Executor)).toEqual({ vacuumed: false });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(await skips()).toEqual([skipped]);
  });

  // The question put to Postgres, with a real role without rights. Making one takes a superuser: CI's test
  // role is one, the one the compose init script creates is not.
  it("is recognised by Postgres itself", async ({ skip }) => {
    const [me] = await rows<{ rolsuper: boolean }>(sql`select rolsuper from pg_roles where rolname = current_user`);
    skip(!me?.rolsuper, "creating a role needs a superuser");
    class Rollback extends Error {}
    const role = `kno_vacuum_probe_${randomUUID().replaceAll("-", "")}`;
    let answer: { vacuumed: boolean } | undefined;
    await db
      .transaction(async (tx) => {
        await tx.execute(sql.raw(`create role ${role}`));
        await tx.execute(sql.raw(`set local role ${role}`));
        answer = await vacuumChunks(tx);
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
    expect(answer).toEqual({ vacuumed: false });
    expect(await skips()).toEqual([skipped]);
  });
});