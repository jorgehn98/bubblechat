import { randomUUID } from "node:crypto";
import { getEventListeners } from "node:events";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import type { AdminScope } from "@/platform/domain";
import type * as Jobs from "@/platform/jobs";

import { addText, ingest, search, type KnowledgeHit } from "./index";
import { EMBEDDING_MODEL } from "./internal/limits";
import { hybridSearch } from "./internal/search";
import { startFakeEmbeddings, vectorOf, type FakeEmbeddings } from "./internal/test-kit";
import { normalizeSearchText } from "./internal/text";

// The queue is not running in tests: documents are ingested by calling the job's handler.
vi.mock("@/platform/jobs", async (original) => ({
  ...(await original<typeof Jobs>()),
  sendJob: async () => "job",
}));

// A database of its own. The other files of a run share one, and what they leave in `kno_chunks` changes the HNSW
// graph the comparison with an exact scan walks (KNO-D1): live chunks of other bots, and deleted ones, which not
// even VACUUM FULL drops while a transaction of that database can still see them.
const runUrl = inject("testDatabaseUrl");
const database = `${new URL(runUrl).pathname.slice(1)}_search`;
const url = Object.assign(new URL(runUrl), { pathname: `/${database}` }).toString();
const server = createDb(runUrl, { max: 1 });
const db = createDb(url, { max: 4 });
let fake: FakeEmbeddings;

beforeAll(async () => {
  fake = await startFakeEmbeddings();
  process.env.OPENROUTER_BASE_URL = fake.baseUrl;
  process.env.OPENROUTER_API_KEY = "test-key";
  // The cores read it on their first query, so every one of them lands in this file's database.
  process.env.DATABASE_URL = url;
  await server.execute(sql.raw(`create database "${database}"`));
  await runMigrations(url);
  await seedShops();
}, 60_000);

afterAll(async () => {
  await fake.close();
  await db.$client.end({ timeout: 5 });
  await closeDb();
  await server.execute(sql.raw(`drop database if exists "${database}" with (force)`));
  await server.$client.end({ timeout: 5 });
});

beforeEach(() => {
  fake.mode = "ok";
  fake.requests.length = 0;
  fake.rerankMode = "reverse";
  fake.reranks.length = 0;
});

const admin: AdminScope = { kind: "admin", userId: randomUUID() };

// A fictitious shop: documents with headings, and the questions its customers ask, each with the sentence
// that answers it. The stand-in embedding is lexical, so this measures the whole retrieval path (chunking,
// storage, both branches, fusion) and not the quality of a real model, which is measured with real data.
const SHOP: Record<string, string> = {
  "Returns policy": `# Returns policy

## Window

Customers may return any unopened product within thirty days of delivery for a full refund to the original payment method.

## Faulty items

A faulty item is collected free of charge and replaced within five working days after our workshop confirms the defect.`,
  Shipping: `# Shipping

## Delivery times

Standard delivery takes three to five working days inside the country and ten days for international parcels.

## Express

Express courier delivery arrives the next morning when the order is placed before two in the afternoon.`,
  Warranty: `# Warranty

The warranty covers manufacturing defects for twenty four months from the purchase date, so keep the invoice and the serial number.

## Exclusions

Water damage, drops and unauthorized repairs void the warranty coverage.`,
  "Opening hours": `# Opening hours

The showroom opens from nine to six on weekdays and from ten to two on Saturdays, and stays closed on Sundays.

## Holidays

During public holidays the showroom closes, but the online store keeps taking orders.`,
  "Sizing guide": `# Sizing guide

## Boots

Winter boots run half a size small, so order one size up if you wear thick wool socks.

## Jackets

Jacket sizes follow the European chart; measure your chest and compare it with the table in the catalogue.`,
  Payment: `# Payment

## Methods

We accept credit cards, bank transfer and cash on delivery for orders below two hundred euros.

## Invoices

An invoice with the company tax number is emailed after the order ships; ask support to correct billing details.`,
  Care: `# Care

## Leather

Clean leather boots with a damp cloth, apply wax every season and never dry them next to a radiator.

## Waterproofing

Spray the waterproofing treatment once a month during winter to keep the membrane breathable.`,
  "Spare parts": "# Spare parts\n\nThe hinge kit ZX-4410 fits the folding table model F200. The gasket pack QR-7781 fits the pressure cooker model P90.",
  Garantía: "# Garantía\n\nLa garantía cubre los defectos de fabricación durante dos años desde la fecha de compra.",
};

const QUESTIONS: { question: string; answer: string }[] = [
  { question: "How many days do I have to return an unopened product?", answer: "within thirty days of delivery" },
  { question: "What happens when an item arrives faulty?", answer: "collected free of charge" },
  { question: "How long does standard delivery take for international parcels?", answer: "ten days for international parcels" },
  { question: "Can I get my order the next morning with the courier?", answer: "arrives the next morning" },
  { question: "How long does the warranty last on manufacturing defects?", answer: "twenty four months" },
  { question: "Is the showroom open on Saturdays?", answer: "ten to two on Saturdays" },
  { question: "Do boots run small, and which size should I order with thick socks?", answer: "half a size small" },
  { question: "Can I pay cash on delivery?", answer: "cash on delivery" },
  { question: "How should I clean leather boots, and can I dry them near a radiator?", answer: "damp cloth" },
  { question: "Which hinge kit fits the folding table?", answer: "ZX-4410" },
  { question: "Where do I get an invoice with the company tax number?", answer: "company tax number" },
];

// A second client's bot with documents that use the same words, to see that nothing crosses over.
const OTHER_SHOP: Record<string, string> = {
  "Returns policy": "# Returns policy\n\nBOT-B-ONLY: customers may return any unopened product within ninety days of delivery for store credit.",
  "Spare parts": "# Spare parts\n\nBOT-B-ONLY: the hinge kit ZX-4410 is discontinued and replaced by the kit ZX-9000.",
};

const state = { botId: "", otherBotId: "", clientId: "" };

async function seedBot(documents: Record<string, string>): Promise<{ botId: string; clientId: string }> {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "Help the visitors.", model: "openai/gpt-x" })).id;
  for (const [name, text] of Object.entries(documents)) {
    const added = await addText(admin, { botId, name, text });
    await ingest({ documentId: added.id });
  }
  return { botId, clientId };
}

async function seedShops(): Promise<void> {
  const shop = await seedBot(SHOP);
  state.botId = shop.botId;
  state.clientId = shop.clientId;
  state.otherBotId = (await seedBot(OTHER_SHOP)).botId;
}

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db.execute<T>(query))];
const topFive = (hits: KnowledgeHit[]) => hits.slice(0, 5).map((hit) => hit.content);

/** A bot whose 40 chunks all share words, so the search always finds more candidates than it returns. */
const crowd = () =>
  seedBot({ Crowd: Array.from({ length: 40 }, (_unused, index) => `## Gadget ${index}\n\nThis gadget is a widget with the shared feature sprocket and unique tag item${index}.`).join("\n\n") });
const withReranker = (botId: string, provider: string | null = null) =>
  db.execute(sql`insert into kno_settings (bot_id, rerank_enabled, rerank_model, rerank_provider, rerank_provider_only) values (${botId}, true, 'cohere/rerank-4-fast', ${provider}, ${provider !== null})`);

describe("search", () => {
  it("finds the answer among the first five for the set of questions (recall@5)", async () => {
    let found = 0;
    const misses: string[] = [];
    for (const { question, answer } of QUESTIONS) {
      const hits = await search(state.botId, question, {});
      expect(hits.length).toBeLessThanOrEqual(6);
      if (topFive(hits).some((content) => content.includes(answer))) found += 1;
      else misses.push(question);
    }
    expect(misses).toEqual([]);
    expect(found / QUESTIONS.length).toBeGreaterThanOrEqual(0.9);
  });

  it("returns the document, the heading path, the content and a score, best first", async () => {
    const hits = await search(state.botId, "Is the showroom open on Saturdays?", {});
    expect(hits[0]).toMatchObject({ documentName: "Opening hours", section: ["Opening hours"], page: null });
    expect(hits[0]?.content).toContain("ten to two on Saturdays");
    const scores = hits.map((hit) => hit.score);
    expect(scores).toEqual(scores.toSorted((a, b) => b - a));
    expect(scores.every((score) => score > 0)).toBe(true);
    const nested = await search(state.botId, "winter boots run half a size small thick wool socks", {});
    expect(nested[0]).toMatchObject({ documentName: "Sizing guide", section: ["Sizing guide", "Boots"] });
  });

  it("gives the same results with the HNSW index as with an exact scan", async () => {
    class Rollback extends Error {}
    const withIndex: KnowledgeHit[][] = [];
    const exact: KnowledgeHit[][] = [];
    let plan = "";
    const inputs = QUESTIONS.map(({ question }) => ({ botId: state.botId, text: normalizeSearchText(question), vector: vectorOf(question), model: EMBEDDING_MODEL }));
    await db
      .transaction(async (tx) => {
        // Without the btree indexes and sequential scans the only way to order by distance is the HNSW index.
        await tx.execute(sql`set local enable_seqscan = off`);
        await tx.execute(sql`drop index kno_chunks_bot_document_idx`);
        await tx.execute(sql`drop index kno_chunks_bot_model_idx`);
        const probe = await tx.execute<{ "QUERY PLAN": string }>(sql`
          explain select id from kno_chunks where bot_id = ${state.botId} and embedding_model = ${EMBEDDING_MODEL}
          order by embedding <=> ${`[${vectorOf("probe").join(",")}]`}::halfvec(1536) limit 30`);
        plan = [...probe].map((row) => row["QUERY PLAN"]).join("\n");
        for (const input of inputs) withIndex.push(await hybridSearch(tx, input));
        await tx.execute(sql`drop index kno_chunks_embedding_hnsw_idx`);
        await tx.execute(sql`set local enable_seqscan = on`);
        for (const input of inputs) exact.push(await hybridSearch(tx, input));
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
    expect(plan).toContain("kno_chunks_embedding_hnsw_idx");
    expect(withIndex).toHaveLength(QUESTIONS.length);
    expect(withIndex).toEqual(exact);
    // The indexes are back: the transaction was rolled back.
    expect(await rows(sql`select indexname from pg_indexes where tablename = 'kno_chunks' order by indexname`)).toEqual([
      { indexname: "kno_chunks_bot_document_idx" },
      { indexname: "kno_chunks_bot_model_idx" },
      { indexname: "kno_chunks_embedding_hnsw_idx" },
      { indexname: "kno_chunks_pkey" },
      { indexname: "kno_chunks_search_tsv_idx" },
    ]);
  });

  it("never returns a chunk of another bot, whatever the words", async () => {
    const own = await search(state.botId, "BOT-B-ONLY hinge kit ZX-4410 ZX-9000 unopened product ninety days store credit", {});
    expect(own.length).toBeGreaterThan(0);
    expect(own.some((hit) => hit.content.includes("BOT-B-ONLY"))).toBe(false);
    const other = await search(state.otherBotId, "How many days do I have to return an unopened product? hinge kit ZX-4410", {});
    expect(other.length).toBeGreaterThan(0);
    expect(other.every((hit) => hit.content.includes("BOT-B-ONLY"))).toBe(true);
    // Also on the full-text branch alone.
    fake.mode = 500;
    const degraded = await search(state.botId, "BOT-B-ONLY ZX-9000", {});
    expect(degraded.some((hit) => hit.content.includes("BOT-B-ONLY"))).toBe(false);
  });

  it("compares the query only with vectors of the bot's model, and finds a chunk of another model by its words (KNO-D12)", async () => {
    const phrase = "xylophone repair manual quarterly schedule";
    const [doc] = await rows<{ id: string }>(sql`select id from kno_documents where bot_id = ${state.botId} limit 1`);
    const vector = `[${vectorOf(phrase).join(",")}]`;
    await db.execute(sql`
      insert into kno_chunks (document_id, bot_id, position, content, search_text, embedding_model, embedding)
      values (${doc?.id as string}, ${state.botId}, 900, ${phrase}, ${phrase}, 'old/model', ${vector}::halfvec(1536))`);
    try {
      // One word no chunk has: the strict text branch matches nothing, so only a vector of the same space could find it.
      expect((await search(state.botId, `${phrase} zebra`, {})).some((hit) => hit.content === phrase)).toBe(false);
      // Its own words find it, so keywords keep answering while a reindex replaces the vectors.
      expect((await search(state.botId, phrase, {})).some((hit) => hit.content === phrase)).toBe(true);
      fake.mode = 500;
      expect((await search(state.botId, `${phrase} zebra`, {})).some((hit) => hit.content === phrase)).toBe(true);
    } finally {
      await db.execute(sql`delete from kno_chunks where position = 900 and bot_id = ${state.botId}`);
    }
  });

  it("falls back to full-text search when the query cannot be embedded, and records the code", async () => {
    fake.mode = 500;
    const hits = await search(state.botId, "ZX-4410 hinge", {});
    expect(hits[0]?.content).toContain("ZX-4410");
    // Case and diacritics do not matter, in the text or in the query.
    expect((await search(state.botId, "GARANTIA defectos", {}))[0]?.documentName).toBe("Garantía");
    const events = await rows<{ data: unknown; subject_id: string; level: string }>(sql`
      select data, subject_id, level from plt_events where code = 'knowledge.search_degraded' and subject_id = ${state.botId}`);
    expect(events.length).toBeGreaterThanOrEqual(2);
    expect(events[0]).toEqual({ data: { errorCode: "http_500" }, subject_id: state.botId, level: "warn" });
  });

  it("answers a natural question from full text alone when any of its words match, the chunk with the most of them first", async () => {
    fake.mode = 500;
    // No chunk holds every word of these questions ("many", "does", "cost", "cuanto"…), so an all-words match finds nothing.
    const english = await search(state.botId, "How many working days does standard delivery take inside the country and what does it cost?", {});
    expect(english[0]).toMatchObject({ documentName: "Shipping", section: ["Shipping", "Delivery times"] });
    expect(english.length).toBeLessThanOrEqual(6);
    const spanish = await search(state.botId, "¿Cuánto dura la garantía de los defectos de fabricación y qué cubre?", {});
    expect(spanish[0]?.documentName).toBe("Garantía");
    // Words that are punctuation for the query language ("or", quotes, minus signs) are never read as operators.
    const hostile = await search(state.botId, 'warranty OR -returns "boots" | & ! (x) :* <-> delivery', {});
    expect(hostile.length).toBeGreaterThan(0);
    // "-returns" is a plain word here, not a negation: the returns chunk still answers.
    expect(hostile.some((hit) => hit.documentName.includes("Returns") || (hit.section ?? "").includes("Returns"))).toBe(true);
  });

  it("waits for a slow query embedding, past the old 4 s, and does not degrade to keywords", async () => {
    fake.mode = "ok";
    fake.delayMs = 4_300;
    fake.requests.length = 0;
    const degraded = () => rows(sql`select 1 from plt_events where code = 'knowledge.search_degraded' and subject_id = ${state.botId}`);
    const before = (await degraded()).length;
    const conversationId = `cnv_${randomUUID()}`;
    try {
      const hits = await search(state.botId, "ZX-4410 hinge", { conversationId });
      expect(hits[0]?.content).toContain("ZX-4410");
    } finally {
      fake.delayMs = 0;
    }
    expect(fake.requests).toHaveLength(1);
    expect((await degraded()).length).toBe(before);
    expect(await rows(sql`select outcome from mdl_calls where conversation_id = ${conversationId} and purpose = 'embedding'`)).toEqual([{ outcome: "completed" }]);
  }, 20_000);
  it("answers nothing when the caller has already given up, without calling the model, and records why", async () => {
    fake.mode = "ok";
    const before = await rows(sql`select 1 from plt_events where code = 'knowledge.search_degraded' and subject_id = ${state.botId} and data = '{"errorCode":"aborted"}'::jsonb`);
    expect(await search(state.botId, "ZX-4410 hinge", { abortSignal: AbortSignal.abort() })).toEqual([]);
    expect(fake.requests).toHaveLength(0);
    const after = await rows(sql`select 1 from plt_events where code = 'knowledge.search_degraded' and subject_id = ${state.botId} and data = '{"errorCode":"aborted"}'::jsonb`);
    expect(after.length).toBe(before.length + 1);
  });

  it("answers nothing when the caller gives up while the embedding is pending", async () => {
    fake.mode = "hang";
    const caller = new AbortController();
    setTimeout(() => caller.abort(), 100);
    const conversationId = `cnv_${randomUUID()}`;
    const started = performance.now();
    expect(await search(state.botId, "ZX-4410 hinge", { abortSignal: caller.signal, conversationId })).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2_000);
    // Wait for the abandoned call to settle, so its request cannot land in the next test's fake.
    await vi.waitFor(async () =>
      expect(await rows(sql`select outcome from mdl_calls where conversation_id = ${conversationId} and purpose = 'embedding'`)).toEqual([{ outcome: "aborted" }]),
    );
  });

  it("leaves nothing listening on the caller's signal once it has answered", async () => {
    const { signal } = new AbortController();
    expect(await search(state.botId, "ZX-4410 hinge", { abortSignal: signal })).not.toEqual([]);
    expect(fake.requests).toHaveLength(1);
    expect(getEventListeners(signal, "abort")).toEqual([]);
  });

  it("trims and caps the query, answers nothing for an empty one, and attributes the embedding to the conversation", async () => {
    expect(await search(state.botId, "   \n ", {})).toEqual([]);
    expect(await search(state.botId, "!!!", {})).toBeDefined();
    expect(fake.requests).toHaveLength(1);
    fake.requests.length = 0;

    const conversationId = `cnv_${randomUUID()}`;
    await search(state.botId, `  ${"warranty ".repeat(100)}  `, { conversationId });
    const embedded = fake.requests[0]?.input[0] ?? "";
    // The query goes after the instruction of the Qwen3 model (KNO-D6), cut to 300 characters.
    const [instruction, query = ""] = embedded.split("\nQuery:");
    expect(instruction).toMatch(/^Instruct: \S/);
    expect(query.length).toBeGreaterThan(0);
    expect(query.length).toBeLessThanOrEqual(300);
    expect(await rows(sql`select 1 from mdl_calls where conversation_id = ${conversationId} and purpose = 'embedding' and bot_id = ${state.botId}`)).toHaveLength(1);
  });

  it("answers nothing for an unknown or malformed bot, or one without documents", async () => {
    expect(await search(randomUUID(), "returns", {})).toEqual([]);
    expect(await search("not-a-uuid", "returns", {})).toEqual([]);
    const empty = (await seedBot({})).botId;
    expect(await search(empty, "returns", {})).toEqual([]);
  });

  it("embeds a query with the instruction Qwen3 documents, and the chunks without it", async () => {
    await search(state.botId, "Do you ship abroad?", {});
    expect(fake.requests.at(-1)).toMatchObject({
      model: EMBEDDING_MODEL,
      input: ["Instruct: Given a question a customer asks a business, retrieve passages of the business's knowledge base that answer it\nQuery:Do you ship abroad?"],
      dimensions: 1536,
      provider: { data_collection: "deny" },
    });
    await seedBot({ Note: "A short note about winter boots and their sizes, long enough to be one chunk of its own." });
    expect(fake.requests.at(-1)?.input).toEqual(["Note\n\n\nA short note about winter boots and their sizes, long enough to be one chunk of its own."]);
  });

  describe("with a reranker (KNO-D14)", () => {
    it("sends 30 fused candidates and keeps the six the reranker ranks best, in its order and with its scores", async () => {
      const { botId } = await crowd();
      const plain = await search(botId, "widget sprocket gadget", {});
      expect(fake.reranks).toEqual([]);
      await withReranker(botId, "cohere");
      const conversationId = `cnv_${randomUUID()}`;
      const hits = await search(botId, "widget sprocket gadget", { conversationId });

      const [request] = fake.reranks;
      expect(request).toMatchObject({ model: "cohere/rerank-4-fast", query: "widget sprocket gadget", top_n: 6, provider: { data_collection: "deny", only: ["cohere"] } });
      expect(request?.documents).toHaveLength(30);
      // What the reranker reads of a chunk is what was embedded of it: the document, the section and the text.
      expect(request?.documents[0]).toMatch(/^Crowd\nGadget \d+\n\nThis gadget/);
      // The fake ranks the candidates backwards: the six last of the search's 30 come first, none of its first six.
      expect(hits).toHaveLength(6);
      expect(hits.map((hit) => hit.score)).toEqual([30, 29, 28, 27, 26, 25].map((rank) => rank / 30));
      expect(hits.some((hit) => plain.some((first) => first.content === hit.content))).toBe(false);
      expect(await rows(sql`select 1 from mdl_calls where bot_id = ${botId} and purpose = 'rerank' and conversation_id = ${conversationId} and cost_state = 'known'`)).toHaveLength(1);
    });

    it("fills the places a partial rerank leaves with the rest of the candidates in the search's order", async () => {
      const { botId } = await crowd();
      const plain = await search(botId, "widget sprocket gadget", {});
      await withReranker(botId);
      fake.rerankMode = "partial";

      const hits = await search(botId, "widget sprocket gadget", {});
      // The one result the reranker gave (the last of the 30 candidates) first, with its score; then the search's own first five.
      expect(hits).toHaveLength(6);
      expect(hits[0]?.score).toBe(1);
      expect(plain.some((hit) => hit.content === hits[0]?.content)).toBe(false);
      expect(hits.slice(1)).toEqual(plain.slice(0, 5));
      expect(await rows(sql`select 1 from plt_events where code = 'knowledge.rerank_degraded' and subject_id = ${botId}`)).toEqual([]);
    });

    it("answers in the search's own order when the rerank fails, and records the code", async () => {
      const { botId } = await crowd();
      const plain = await search(botId, "widget sprocket gadget", {});
      await withReranker(botId);
      fake.rerankMode = 500;

      expect(await search(botId, "widget sprocket gadget", {})).toEqual(plain);
      const events = await rows<{ data: unknown; level: string }>(sql`select data, level from plt_events where code = 'knowledge.rerank_degraded' and subject_id = ${botId}`);
      expect(events).toEqual([{ data: { errorCode: "http_500" }, level: "warn" }]);
    });

    it("still answers in the search's own order when even the event cannot be written", async () => {
      const { botId } = await crowd();
      const plain = await search(botId, "widget sprocket gadget", {});
      await withReranker(botId);
      fake.rerankMode = 500;
      fake.mode = 500;
      // This file's database is its own: refusing these two events here fails no other test.
      await db.execute(sql`alter table plt_events add constraint test_no_degraded check (code not in ('knowledge.rerank_degraded', 'knowledge.search_degraded')) not valid`);
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const hits = await search(botId, "widget sprocket gadget", {});
        expect(hits.map((hit) => hit.documentName)).toEqual(Array(6).fill("Crowd"));
        expect(hits.length).toBe(plain.length);
        // The failed writes are logged with their code only (23514: the check refused them).
        expect(logged.mock.calls).toEqual([["Could not record event knowledge.search_degraded: 23514"], ["Could not record event knowledge.rerank_degraded: 23514"]]);
      } finally {
        logged.mockRestore();
        await db.execute(sql`alter table plt_events drop constraint test_no_degraded`);
      }
    });

    it("does not call the reranker when the search finds six chunks or fewer", async () => {
      const { botId } = await seedBot({ Note: "A short note about winter boots and their sizes, long enough to be one chunk of its own." });
      await withReranker(botId);
      expect(await search(botId, "winter boots", {})).toHaveLength(1);
      expect(fake.reranks).toEqual([]);
    });
  });

  it("returns at most six chunks", async () => {
    const crowded = (
      await seedBot({ Crowd: Array.from({ length: 40 }, (_unused, index) => `## Gadget ${index}\n\nThis gadget is a widget with the shared feature sprocket and unique tag item${index}.`).join("\n\n") })
    ).botId;
    expect(await search(crowded, "widget sprocket gadget", {})).toHaveLength(6);
  });
});
