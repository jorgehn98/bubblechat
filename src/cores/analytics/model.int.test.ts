import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations } from "@/platform/db";
import { type Scope } from "@/platform/domain";

import { analyzeIdle, setAnalyticsSettings } from "./index";
import { analysisRow, goodObject, newBot, newClient, newConversation, setAsideOldConversations } from "./internal/test-kit";

// The analysis through the real `models.generateObject` against a local OpenRouter: what reaches the provider, what is recorded as cost, what is saved.

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };

const fake = { answer: JSON.stringify(goodObject()), requests: [] as Array<Record<string, unknown>>, baseUrl: "", close: async () => {} };
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (req.method !== "POST" || req.url !== "/api/v1/chat/completions") return void res.writeHead(404).end();
  fake.requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>);
  const choices = [{ index: 0, message: { role: "assistant", content: fake.answer }, finish_reason: "stop" }];
  res.writeHead(200, { "content-type": "application/json" }).end(
    JSON.stringify({ id: `gen-${randomUUID()}`, model: "vendor/model-x", provider: "Vendor", choices, usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200, cost: 0.0012 } }),
  );
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  // Before the first getEnv(), which the core reads from the process.
  Object.assign(process.env, { OPENROUTER_BASE_URL: fake.baseUrl, OPENROUTER_API_KEY: "test-key" });
  await runMigrations(url);
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await db.$client.end({ timeout: 5 });
  await closeDb();
});
beforeEach(async () => {
  fake.requests.length = 0;
  fake.answer = JSON.stringify(goodObject());
  await setAsideOldConversations(db);
  await setAnalyticsSettings(admin, { model: "vendor/model-x", idleMinutes: 10 });
});

/** The cost rows of the conversation, read as columns (`models` owns the table: this core never imports its schema). */
async function costRows(conversationId: string) {
  const rows = await db.execute<Record<string, unknown>>(sql`
    select client_id as "clientId", bot_id as "botId", purpose, outcome, cost_state as "costState", cost_usd::text as "costUsd",
      input_tokens as "inputTokens", output_tokens as "outputTokens", error_code as "errorCode"
    from mdl_calls where conversation_id = ${conversationId}`);
  return [...rows];
}

describe("analyzeIdle with the real model call", () => {
  it("sends the transcript with the bot's privacy, records the cost apart as analytics, and saves the answer", async () => {
    const clientId = await newClient(db);
    const botId = await newBot(db, clientId, true);
    const id = await newConversation(db, { clientId, botId, texts: ["¿Hacéis envíos?", "Sí, a toda España."] });

    expect((await analyzeIdle()).done).toBe(1);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({ model: "vendor/model-x", provider: { data_collection: "deny", zdr: true } });
    expect(JSON.stringify(fake.requests[0])).toContain("¿Hacéis envíos?");
    expect(await analysisRow(db, id)).toMatchObject({ status: "done", intent: "price", resolution: "resolved", flag: null });
    const [cost, ...more] = await costRows(id);
    expect(more).toEqual([]);
    expect(cost).toMatchObject({ clientId, botId, purpose: "analytics", outcome: "completed", costState: "known", costUsd: "0.001200000000", inputTokens: 120, outputTokens: 80 });
  });

  it("clips an answer that is too long to what the table takes, instead of losing a paid run (ANA-D3)", async () => {
    const clientId = await newClient(db);
    const botId = await newBot(db, clientId);
    const id = await newConversation(db, { clientId, botId });
    fake.answer = JSON.stringify({
      ...goodObject(),
      summaryEs: "a".repeat(500),
      summaryEn: `${"b".repeat(399)}😀tail`,
      topics: Array.from({ length: 8 }, (_, index) => `${index}${"t".repeat(60)}`),
      unanswered: Array.from({ length: 7 }, (_, index) => `${index}${"q".repeat(300)}`),
    });

    await analyzeIdle();
    const row = await analysisRow(db, id);
    expect(row).toMatchObject({ status: "done", errorCode: null, runs: 1, summaryEs: "a".repeat(400), summaryEn: "b".repeat(399) });
    expect(row?.topics).toEqual(Array.from({ length: 5 }, (_, index) => `${index}${"t".repeat(39)}`));
    expect(row?.unanswered).toEqual(Array.from({ length: 5 }, (_, index) => `${index}${"q".repeat(199)}`));
  });

  it.each([["an intent outside the list", { intent: "gossip" }]])("saves a failed run with schema_mismatch for %s, keeping its cost", async (_what, wrong) => {
    const clientId = await newClient(db);
    const botId = await newBot(db, clientId);
    const id = await newConversation(db, { clientId, botId });
    fake.answer = JSON.stringify({ ...goodObject(), ...wrong });

    await analyzeIdle();
    expect(await analysisRow(db, id)).toMatchObject({ status: "failed", errorCode: "schema_mismatch", runs: 1, summaryEs: null });
    const [cost] = await costRows(id);
    expect(cost).toMatchObject({ purpose: "analytics", outcome: "failed", errorCode: "schema_mismatch", costUsd: "0.001200000000" });
  });
});
