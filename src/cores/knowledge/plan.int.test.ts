import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import type { AdminScope } from "@/platform/domain";

import { EMBEDDING_MODEL } from "./internal/limits";
import { HYBRID_SETTINGS, hybridQuery } from "./internal/search";
import { chunkExistsSql } from "./internal/store";
import { vectorOf } from "./internal/test-kit";

// The plan of the real search statement, on a table big enough for the planner to choose (KNO-D1): several
// thousand chunks, spread over two bots, with the planner's own settings and statistics.

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
const admin: AdminScope = { kind: "admin", userId: randomUUID() };
// The planner starts to prefer the HNSW index to the btree and a sort somewhere past 4,000 chunks in the table
// (measured: 4,000 chose the btree, 5,000 the index); 8,000 leaves a margin.
const PER_BOT = 4_000;
/** The bots this file seeded: its thousands of random vectors must not stay in the shared database. */
const seededBots: string[] = [];

beforeAll(() => runMigrations(url));
afterAll(async () => {
  // Other test files search the same table: take out what was seeded, and rebuild the table and its HNSW
  // index (VACUUM FULL) so that the dead entries of the deleted vectors do not stay in the graph.
  await db.execute(sql`delete from kno_documents where bot_id in ${seededBots}`);
  await db.execute(sql.raw("vacuum full kno_chunks"));
  await db.$client.end({ timeout: 5 });
  await closeDb();
  // Rewriting 8,000 chunks and their HNSW index can pass the default 10 s on a loaded machine.
}, 60_000);

/** Two bots of one client with a ready document of `PER_BOT` chunks each, whose embeddings are random. */
async function seedTwoBots(): Promise<string> {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const bots = await Promise.all(["A", "B"].map(async (name) => (await createBot(admin, { clientId, name, systemPrompt: "p", model: "openai/gpt-x" })).id));
  seededBots.push(...bots);
  for (const botId of bots) {
    const [doc] = await db.execute<{ id: string }>(sql`
      insert into kno_documents (bot_id, client_id, name, name_key, type, characters, text, status, embedding_model, embedding_dimensions, chunk_count)
      values (${botId}, ${clientId}, 'big', 'big', 'text', 4, 'text', 'ready', ${EMBEDDING_MODEL}, 1536, ${PER_BOT}) returning id`);
    // The correlated "n > 0" makes the subquery run for each row: a different random vector per chunk.
    await db.execute(sql`
      insert into kno_chunks (document_id, bot_id, position, heading_path, content, search_text, embedding_model, embedding)
      select ${doc?.id}::uuid, ${botId}::uuid, n, '{}', 'chunk ' || n, 'chunk word' || (n % 300) || ' common', ${EMBEDDING_MODEL},
        (select array_agg((random() - 0.5)::real) from generate_series(1, 1536) g where n > 0)::real[]::halfvec(1536)
      from generate_series(1, ${PER_BOT}) n`);
  }
  await db.execute(sql`analyze kno_chunks`);
  return bots[0] as string;
}

const explain = async (statement: ReturnType<typeof sql>) =>
  [...(await db.execute<{ "QUERY PLAN": string }>(sql`explain ${statement}`))].map((row) => row["QUERY PLAN"]).join("\n");

describe("the plan of the hybrid search", () => {
  let botId: string;
  beforeAll(async () => {
    botId = await seedTwoBots();
  }, 120_000);

  it("uses the HNSW index for the vector branch, with the real statement, both bots' chunks in the table and the planner free to choose", async () => {
    const plan = await db.transaction(async (tx) => {
      for (const setting of HYBRID_SETTINGS) await tx.execute(sql.raw(setting));
      const rows = await tx.execute<{ "QUERY PLAN": string }>(sql`explain ${hybridQuery({ botId, text: "chunk word7", vector: vectorOf("probe"), model: EMBEDDING_MODEL })}`);
      return [...rows].map((row) => row["QUERY PLAN"]);
    });
    // The vector literal is cut out so that a failure message stays readable.
    const lines = plan.map((line) => line.replace(/'\[[-0-9.,e]+\]'/g, "'[vector]'"));
    expect(lines.some((line) => line.includes("Index Scan using kno_chunks_embedding_hnsw_idx on kno_chunks"))).toBe(true);
  }, 120_000);

  it("answers from the (bot, model) index whether a bot has a chunk of a model it has none of", async () => {
    // The case of a reindex: without the index it would read all 4,000 of the bot's chunks to find none. (For a model
    // that half the table has, the planner may scan and stop at the first match, which is as cheap.)
    expect(await explain(chunkExistsSql(botId, "vendor/new-embedding"))).toMatch(/Index Only Scan using kno_chunks_bot_model_idx on kno_chunks/);
  });
});
