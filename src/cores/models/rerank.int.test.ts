import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";
import { listEvents } from "@/platform/events";
import { InvalidRecordError } from "@/platform/events/codes";

import { ModelCallError } from "./index";
import type { RerankInput } from "./internal/input";
import { startRerank } from "./internal/rerank";
import { startFakeManagement, type FakeAnswer, type FakeManagement } from "./internal/test-kit";
import type { Transport } from "./internal/transport";
import { mdlCalls } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
let fake: FakeManagement;
let transport: Transport;

const SECRET_QUERY = "Soy Ana, llámame al 600 000 000";
const DOCUMENTS = ["envíos a Canarias", "devoluciones", "garantía de dos años", "horario de la tienda"];

let calls = 0;
function rerankInput(overrides: Partial<RerankInput> = {}): RerankInput {
  calls += 1;
  return {
    clientId: `cli_rr_${calls}`,
    botId: `bot_rr_${calls}`,
    conversationId: `cnv_rr_${calls}`,
    model: "cohere/rerank-4-fast",
    query: SECRET_QUERY,
    documents: DOCUMENTS,
    topN: 2,
    ...overrides,
  };
}

/** A rerank answer as OpenRouter's OpenAPI describes it. */
function ranked(results: { index: number; relevance_score: number }[], usage: Record<string, unknown> | null = { cost: 0.002, total_tokens: 140, search_units: 1 }): FakeAnswer {
  return {
    status: 200,
    body: {
      id: "orid-rerank-1",
      model: "cohere/rerank-4-fast",
      provider: "Cohere",
      results: results.map((result) => ({ ...result, document: { text: DOCUMENTS[result.index] } })),
      ...(usage === null ? {} : { usage }),
    },
  };
}

const rowsOf = (clientId: string) => db.select().from(mdlCalls).where(eq(mdlCalls.clientId, clientId));

async function events(clientId: string) {
  const page = await listEvents({ clientId, limit: 20 }, db);
  return page.items.map(({ level, code, data }) => ({ level, code, data }));
}

beforeAll(async () => {
  await runMigrations(url);
  fake = await startFakeManagement();
  transport = { apiKey: "test-key", baseURL: fake.baseURL, keyMode: "instance" };
});

beforeEach(() => fake.reset());

afterAll(async () => {
  await fake.close();
  await db.$client.end({ timeout: 5 });
});

describe("rerank", () => {
  it("returns the best documents first, cut to topN, and records one rerank row with the reported cost", async () => {
    fake.answer("POST /rerank", ranked([{ index: 2, relevance_score: 0.4 }, { index: 0, relevance_score: 0.91 }, { index: 3, relevance_score: 0.1 }]));
    const input = rerankInput();
    const result = await startRerank(input, { db, transport });

    expect(result.ranking).toEqual([{ index: 0, score: 0.91 }, { index: 2, score: 0.4 }]);
    const [row, ...others] = await rowsOf(input.clientId);
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      turnId: result.turnId,
      step: 0,
      botId: input.botId,
      conversationId: input.conversationId,
      purpose: "rerank",
      keyMode: "instance",
      modelRequested: "cohere/rerank-4-fast",
      modelUsed: "cohere/rerank-4-fast",
      providerName: "Cohere",
      generationId: null,
      inputTokens: 140,
      outputTokens: 0,
      costUsd: "0.002000000000",
      costState: "known",
      outcome: "completed",
      errorCode: null,
    });
    expect(await events(input.clientId)).toEqual([]);
  });

  it("records the duration of the request and no first token, including on failure", async () => {
    let current = 0;
    const clock = () => {
      const value = current;
      current += 20;
      return value;
    };
    fake.answer("POST /rerank", ranked([{ index: 1, relevance_score: 0.5 }]));
    const ok = rerankInput();
    await startRerank(ok, { db, transport, now: clock });
    expect(await rowsOf(ok.clientId)).toMatchObject([{ durationMs: 20, firstTokenMs: null }]);

    fake.answer("POST /rerank", { status: 503, body: { error: { code: 503 } } });
    const failed = rerankInput();
    await expect(startRerank(failed, { db, transport, now: clock })).rejects.toBeInstanceOf(ModelCallError);
    expect(await rowsOf(failed.clientId)).toMatchObject([{ outcome: "failed", durationMs: 20, firstTokenMs: null }]);
  });

  it("sends the model, query, documents, top_n, the data policy and the conversation as session, with the key", async () => {
    fake.answer("POST /rerank", ranked([{ index: 1, relevance_score: 0.5 }]));
    const input = rerankInput();
    await startRerank(input, { db, transport });
    await startRerank(rerankInput({ conversationId: undefined, provider: { slug: "cohere", only: false } }), { db, transport });
    await startRerank(rerankInput({ provider: { slug: "amazon-bedrock/eu-central-1", only: true }, privacy: { zdr: true } }), { db, transport });

    const [plain, prefer, only] = fake.to("POST /rerank");
    expect(plain?.authorization).toBe("Bearer test-key");
    expect(plain?.body).toEqual({
      model: "cohere/rerank-4-fast",
      query: SECRET_QUERY,
      documents: DOCUMENTS,
      top_n: 2,
      provider: { data_collection: "deny" },
      session_id: input.conversationId,
    });
    expect(prefer?.body).toMatchObject({ provider: { data_collection: "deny", order: ["cohere"] } });
    expect(prefer?.body).not.toHaveProperty("session_id");
    expect(only?.body).toMatchObject({ provider: { data_collection: "deny", zdr: true, only: ["amazon-bedrock/eu-central-1"] } });
  });

  it("marks the cost unavailable with a warning when the response has none", async () => {
    fake.answer("POST /rerank", ranked([{ index: 1, relevance_score: 0.5 }], null));
    const input = rerankInput();
    const result = await startRerank(input, { db, transport });

    expect(result.ranking).toEqual([{ index: 1, score: 0.5 }]);
    expect(await rowsOf(input.clientId)).toMatchObject([{ costUsd: null, costState: "unavailable", outcome: "completed", inputTokens: null }]);
    expect(await events(input.clientId)).toEqual([{ level: "warn", code: "models.cost_unavailable", data: { botId: input.botId, step: 0 } }]);
  });

  it("fails on an HTTP error with a safe code and never reads or logs the body", async () => {
    fake.answer("POST /rerank", { status: 503, body: { error: { message: `upstream echoed: ${SECRET_QUERY}` } } });
    const input = rerankInput();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(startRerank(input, { db, transport })).rejects.toThrow(new ModelCallError("http_503"));
      expect(JSON.stringify(error.mock.calls)).not.toContain("600 000 000");
    } finally {
      error.mockRestore();
    }
    expect(await rowsOf(input.clientId)).toMatchObject([{ outcome: "failed", errorCode: "http_503", costState: "unavailable", costUsd: null }]);
    expect(await events(input.clientId)).toEqual([{ level: "error", code: "models.call_failed", data: { botId: input.botId, step: 0, errorCode: "http_503" } }]);
  });

  it.each([
    ["a document named twice", [{ index: 1, relevance_score: 0.9 }, { index: 1, relevance_score: 0.2 }]],
    ["a document that was not sent", [{ index: 4, relevance_score: 0.9 }]],
    ["no results", []],
  ])("refuses an answer with %s as invalid_response, keeping the cost that was paid", async (_case, results) => {
    fake.answer("POST /rerank", ranked(results));
    const input = rerankInput();
    await expect(startRerank(input, { db, transport })).rejects.toThrow(new ModelCallError("invalid_response"));
    expect(await rowsOf(input.clientId)).toMatchObject([{ outcome: "failed", errorCode: "invalid_response", costUsd: "0.002000000000", costState: "known" }]);
  });

  it("gives up at its deadline with timeout, and a caller's abort is aborted without an event", async () => {
    const gate = { open: () => {} };
    fake.before("POST /rerank", () => new Promise<void>((resolve) => (gate.open = resolve)));
    fake.answer("POST /rerank", ranked([{ index: 0, relevance_score: 0.5 }]));
    try {
      const slow = rerankInput();
      await expect(startRerank(slow, { db, transport, timeoutMs: 50 })).rejects.toThrow(new ModelCallError("timeout"));
      expect(await rowsOf(slow.clientId)).toMatchObject([{ outcome: "failed", errorCode: "timeout" }]);
      gate.open();

      const controller = new AbortController();
      const left = rerankInput({ abortSignal: controller.signal });
      const pending = startRerank(left, { db, transport });
      setTimeout(() => controller.abort(), 20);
      await expect(pending).rejects.toThrow(new ModelCallError("aborted"));
      expect(await rowsOf(left.clientId)).toMatchObject([{ outcome: "aborted", errorCode: null }]);
      expect(await events(left.clientId)).toEqual([]);
    } finally {
      gate.open();
    }
  });

  it("counts a deadline or an abort while the body arrives as timeout or aborted, not as an invalid answer", async () => {
    fake.answer("POST /rerank", { ...ranked([{ index: 0, relevance_score: 0.5 }]), bodyDelayMs: 300 });
    const slow = rerankInput();
    await expect(startRerank(slow, { db, transport, timeoutMs: 100 })).rejects.toThrow(new ModelCallError("timeout"));
    expect(await rowsOf(slow.clientId)).toMatchObject([{ outcome: "failed", errorCode: "timeout" }]);

    const controller = new AbortController();
    const left = rerankInput({ abortSignal: controller.signal });
    const pending = startRerank(left, { db, transport });
    setTimeout(() => controller.abort(), 100);
    await expect(pending).rejects.toThrow(new ModelCallError("aborted"));
    expect(await rowsOf(left.clientId)).toMatchObject([{ outcome: "aborted", errorCode: null }]);
  });

  it("keeps the purpose check for new rows, though it was added without scanning the old ones", async () => {
    const row = { turnId: crypto.randomUUID(), step: 0, clientId: "cli_rr_check", botId: "bot_rr_check", keyMode: "instance", modelRequested: "x/y", outcome: "started", costState: "pending" } as const;
    await db.insert(mdlCalls).values({ ...row, purpose: "rerank" });
    await expect(db.insert(mdlCalls).values({ ...row, turnId: crypto.randomUUID(), purpose: "bogus" as "rerank" })).rejects.toThrow(/Failed query/);
    const [check] = await db.execute<{ definition: string }>(sql`select pg_get_constraintdef(oid) as definition from pg_constraint where conname = 'mdl_calls_purpose_check'`);
    expect(check?.definition).toContain("'rerank'");
  });

  it("refuses an input it cannot send before writing or calling anything", async () => {
    const input = rerankInput({ topN: 5 });
    await expect(startRerank(input, { db, transport })).rejects.toBeInstanceOf(InvalidRecordError);
    await expect(startRerank(rerankInput({ provider: { slug: "Not A Slug", only: true } }), { db, transport })).rejects.toBeInstanceOf(InvalidRecordError);
    expect(fake.to("POST /rerank")).toEqual([]);
    expect(await rowsOf(input.clientId)).toEqual([]);
  });
});
