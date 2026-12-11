import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb } from "@/platform/db/client";
import { runMigrations } from "@/platform/db/migrate";
import { InvalidInputError, type Scope } from "@/platform/domain";

import { costBreakdown, dailyCostByClient, tokenUsage } from "./index";
import { mdlCalls, mdlDailyActuals, mdlReconciledDays } from "./schema";

const db = createDb(inject("testDatabaseUrl"), { max: 2 });

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(async () => {
  await closeDb();
  await db.$client.end({ timeout: 5 });
});

type Call = Partial<typeof mdlCalls.$inferInsert> & { clientId: string };

const call = (day: string, costUsd: string | null, { clientId, ...rest }: Call) =>
  db.insert(mdlCalls).values({
    turnId: randomUUID(),
    step: 0,
    at: new Date(`${day}T12:00:00Z`),
    clientId,
    botId: `${clientId}_bot1`,
    purpose: "chat",
    keyMode: "client",
    modelRequested: "openai/gpt-x",
    outcome: "completed",
    costState: costUsd === null ? "pending" : "known",
    costUsd,
    ...rest,
  });

/** A reconciled day with the real figure of each model; a pasted key has the single model `*`. */
async function figure(clientId: string, day: string, models: Record<string, string>, actualUsd: string) {
  await db.insert(mdlReconciledDays).values({ clientId, day, source: "*" in models ? "key_usage" : "activity", status: "ok", actualUsd });
  for (const [model, usageUsd] of Object.entries(models)) await db.insert(mdlDailyActuals).values({ clientId, day, model, usageUsd });
}

const A = "cli_cost_a";
const B = "cli_cost_b";
const bot1 = `${A}_bot1`;
const bot2 = `${A}_bot2`;
const march = { from: "2026-03-01", to: "2026-03-31" };

const usd = (value: number) => value.toFixed(12);

describe("the cost reads of billing", () => {
  beforeAll(async () => {
    // 1st: not reconciled, with both keys and a call still pending.
    await call("2026-03-01", "1.0", { clientId: A, modelUsed: "OpenAI/GPT-X" });
    await call("2026-03-01", "0.5", { clientId: A, botId: bot2, purpose: "embedding", keyMode: "instance", modelRequested: "qwen/embed" });
    await call("2026-03-01", null, { clientId: A });
    // 2nd: reconciled from /activity. The instance call is not part of the real figure.
    await call("2026-03-02", "0.2", { clientId: A });
    await call("2026-03-02", "0.1", { clientId: A, botId: bot2, purpose: "analytics" });
    await call("2026-03-02", "0.05", { clientId: A, keyMode: "instance" });
    await figure(A, "2026-03-02", { "OpenAI/gpt-x": "2", "qwen/embed": "1" }, "3");
    // 3rd: reconciled with a pasted key, which says nothing about models.
    await call("2026-03-03", "0.1", { clientId: A, modelRequested: "a/model" });
    await call("2026-03-03", "0.2", { clientId: A, botId: bot2, modelRequested: "b/model" });
    await figure(A, "2026-03-03", { "*": "0.9" }, "0.9");
    // 4th and 5th: a real figure without any call here. 6th: reconciled and empty.
    await figure(A, "2026-03-04", { "x/y": "0.4" }, "0.4");
    await figure(A, "2026-03-05", { "*": "0.25" }, "0.25");
    await figure(A, "2026-03-06", {}, "0");
    // A failed day counts at its estimate; another client's calls never show.
    await db.insert(mdlReconciledDays).values({ clientId: B, day: "2026-03-02", source: "activity", status: "failed", errorCode: "http_500" });
    await call("2026-03-02", "7", { clientId: B, keyMode: "instance" });
  });

  it("gives each client and day its real figure when there is one, and its estimate otherwise", async () => {
    const day = (date: string, costUsd: number, estimate: number, actual: number | null, pendingCalls: number, keyMode: string) => ({
      clientId: A,
      day: date,
      costUsd: usd(costUsd),
      reconciled: actual !== null,
      estimateUsd: usd(estimate),
      actualUsd: actual === null ? null : usd(actual),
      pendingCalls,
      keyMode,
    });
    expect(await dailyCostByClient({ ...march, clientIds: [B, A, "cli_cost_none"] })).toEqual([
      day("2026-03-01", 1.5, 1.5, null, 1, "mixed"),
      day("2026-03-02", 3.05, 0.35, 3, 0, "mixed"),
      day("2026-03-03", 0.9, 0.3, 0.9, 0, "client"),
      day("2026-03-04", 0.4, 0, 0.4, 0, "client"),
      day("2026-03-05", 0.25, 0, 0.25, 0, "client"),
      // A reconciled day without spend is listed too: billing counts the reconciled days.
      day("2026-03-06", 0, 0, 0, 0, "client"),
      { clientId: B, day: "2026-03-02", costUsd: usd(7), reconciled: false, estimateUsd: usd(7), actualUsd: null, pendingCalls: 0, keyMode: "instance" },
    ]);
    expect((await dailyCostByClient({ from: "2026-03-02", to: "2026-03-02", clientIds: [A] })).map((entry) => entry.day)).toEqual(["2026-03-02"]);
    expect(await dailyCostByClient({ ...march, clientIds: [] })).toEqual([]);
  });

  it("splits by bot and purpose in proportion, by model from /activity, and leaves the rest unattributed", async () => {
    // Every list adds up to the 6.10 of the days above.
    expect(await costBreakdown({ clientId: A, ...march })).toEqual({
      byBot: [
        { key: bot1, usd: usd(3.35) },
        { key: bot2, usd: usd(2.1) },
        { key: null, usd: usd(0.65) },
      ],
      byPurpose: [
        { key: "chat", usd: usd(3.95) },
        { key: "analytics", usd: usd(1) },
        { key: null, usd: usd(0.65) },
        { key: "embedding", usd: usd(0.5) },
      ],
      byModel: [
        { key: "openai/gpt-x", usd: usd(3.05) },
        { key: "qwen/embed", usd: usd(1.5) },
        { key: "b/model", usd: usd(0.6) },
        { key: "x/y", usd: usd(0.4) },
        { key: "a/model", usd: usd(0.3) },
        { key: null, usd: usd(0.25) },
      ],
    });
  });

  it("rounds each part to twelve decimals", async () => {
    const clientId = "cli_cost_thirds";
    for (const bot of ["b1", "b2", "b3"]) await call("2026-03-10", "0.1", { clientId, botId: bot });
    await figure(clientId, "2026-03-10", { "openai/gpt-x": "1" }, "1");

    const { byBot } = await costBreakdown({ clientId, ...march });
    expect(byBot).toEqual(["b1", "b2", "b3"].map((key) => ({ key, usd: "0.333333333333" })));
  });

  it("adds embeddings on top of the real figure when /activity does not report them", async () => {
    const clientId = "cli_cost_embeddings";
    await call("2026-03-11", "0.1", { clientId });
    await call("2026-03-11", "0.4", { clientId, purpose: "embedding", modelRequested: "qwen/embed" });
    await figure(clientId, "2026-03-11", { "openai/gpt-x": "0.2" }, "0.2");

    const options = { includesEmbeddings: false };
    expect(await dailyCostByClient({ ...march, clientIds: [clientId] }, options)).toMatchObject([{ costUsd: usd(0.6), actualUsd: usd(0.2) }]);
    expect((await costBreakdown({ clientId, ...march }, options)).byPurpose).toEqual([
      { key: "embedding", usd: usd(0.4) },
      { key: "chat", usd: usd(0.2) },
    ]);
    expect(await dailyCostByClient({ ...march, clientIds: [clientId] })).toMatchObject([{ costUsd: usd(0.2) }]);
  });

  it("counts a rerank as its own purpose, covered by the real figure of the client's key like any other call (MDL-D28)", async () => {
    const clientId = "cli_cost_rerank";
    await call("2026-03-13", "0.3", { clientId });
    await call("2026-03-13", "0.1", { clientId, purpose: "rerank", modelRequested: "cohere/rerank-4-fast" });
    await figure(clientId, "2026-03-13", { "openai/gpt-x": "0.6", "cohere/rerank-4-fast": "0.2" }, "0.8");

    expect(await dailyCostByClient({ ...march, clientIds: [clientId] })).toMatchObject([{ estimateUsd: usd(0.4), costUsd: usd(0.8), reconciled: true }]);
    const breakdown = await costBreakdown({ clientId, ...march });
    expect(breakdown.byPurpose).toEqual([
      { key: "chat", usd: usd(0.6) },
      { key: "rerank", usd: usd(0.2) },
    ]);
    expect(breakdown.byModel).toEqual([
      { key: "openai/gpt-x", usd: usd(0.6) },
      { key: "cohere/rerank-4-fast", usd: usd(0.2) },
    ]);
  });

  it("counts an embedding or rerank model in one row whatever each provider calls it, and a chat step under the model that answered", async () => {
    const clientId = "cli_cost_model_names";
    const rerank = { clientId, purpose: "rerank" as const, modelRequested: "cohere/rerank-4-fast" };
    await call("2026-03-15", "0.002", { ...rerank, modelUsed: "rerank-v4.0-fast", providerName: "Cohere" });
    await call("2026-03-15", "0.0022", { ...rerank, modelUsed: "Cohere-rerank-v4.0-fast", providerName: "Azure" });
    await call("2026-03-15", "0.001", { clientId, purpose: "embedding", modelRequested: "openai/text-embedding-3-small", modelUsed: "text-embedding-3-small" });
    await call("2026-03-15", "0.3", { clientId, modelUsed: "vendor/fallback-x" });

    const breakdown = await costBreakdown({ clientId, ...march });
    expect(breakdown.byModel).toEqual([
      { key: "vendor/fallback-x", usd: usd(0.3) },
      { key: "cohere/rerank-4-fast", usd: usd(0.0042) },
      { key: "openai/text-embedding-3-small", usd: usd(0.001) },
    ]);
  });

  it("adds reranks on top of the real figure at their estimate when /activity does not report them, but never on a pasted key's total", async () => {
    const clientId = "cli_cost_rerank_unreported";
    await call("2026-03-14", "0.3", { clientId });
    await call("2026-03-14", "0.1", { clientId, purpose: "rerank", modelRequested: "cohere/rerank-4-fast" });
    await figure(clientId, "2026-03-14", { "openai/gpt-x": "0.6" }, "0.6");
    const pasted = "cli_cost_rerank_pasted";
    await call("2026-03-14", "0.3", { clientId: pasted });
    await call("2026-03-14", "0.1", { clientId: pasted, purpose: "rerank", modelRequested: "cohere/rerank-4-fast" });
    await figure(pasted, "2026-03-14", { "*": "1" }, "1");

    const options = { includesRerank: false };
    expect(await dailyCostByClient({ ...march, clientIds: [clientId, pasted] }, options)).toMatchObject([
      // Ordered by client id.
      { clientId: pasted, costUsd: usd(1), actualUsd: usd(1) },
      { clientId, costUsd: usd(0.7), actualUsd: usd(0.6) },
    ]);
    expect((await costBreakdown({ clientId, ...march }, options)).byPurpose).toEqual([
      { key: "chat", usd: usd(0.6) },
      { key: "rerank", usd: usd(0.1) },
    ]);
    // Reported, the real figure stands for it: nothing on top.
    expect(await dailyCostByClient({ ...march, clientIds: [clientId] })).toMatchObject([{ costUsd: usd(0.6) }]);
  });

  it("never adds embeddings on top of a pasted key's total", async () => {
    const clientId = "cli_cost_pasted_embeddings";
    await call("2026-03-12", "0.1", { clientId });
    await call("2026-03-12", "0.4", { clientId, purpose: "embedding", modelRequested: "qwen/embed" });
    await figure(clientId, "2026-03-12", { "*": "1" }, "1");

    const options = { includesEmbeddings: false };
    expect(await dailyCostByClient({ ...march, clientIds: [clientId] }, options)).toMatchObject([{ costUsd: usd(1), actualUsd: usd(1) }]);
    const breakdown = await costBreakdown({ clientId, ...march }, options);
    expect(breakdown.byPurpose).toEqual([
      { key: "embedding", usd: usd(0.8) },
      { key: "chat", usd: usd(0.2) },
    ]);
    expect(breakdown.byModel).toEqual([
      { key: "qwen/embed", usd: usd(0.8) },
      { key: "openai/gpt-x", usd: usd(0.2) },
    ]);
  });

  it("refuses a reversed or too long range, a malformed id and too many clients", async () => {
    await expect(dailyCostByClient({ from: "2025-01-01", to: "2026-02-05", clientIds: [A] })).resolves.toEqual([]);
    const refused = [
      { from: "2026-03-02", to: "2026-03-01", clientIds: [A] },
      { from: "2025-01-01", to: "2026-02-06", clientIds: [A] },
      { from: "2026-02-30", to: "2026-03-01", clientIds: [A] },
      { ...march, clientIds: ["not an id"] },
      { ...march, clientIds: Array.from({ length: 501 }, (_, index) => `cli_${index}`) },
    ];
    for (const input of refused) await expect(dailyCostByClient(input)).rejects.toBeInstanceOf(InvalidInputError);
    await expect(costBreakdown({ clientId: "not an id", ...march })).rejects.toBeInstanceOf(InvalidInputError);
    await expect(costBreakdown({ clientId: A, from: "2026-03-02", to: "2026-03-01" })).rejects.toBeInstanceOf(InvalidInputError);
  });
});

const tokens = (inputTokens: number, outputTokens: number) => ({ inputTokens, outputTokens });

/** A call with `input` tokens in and twice as many out; its cost must never show in a token count. */
const seed = (at: Date, clientId: string, botId: string, appearanceId: string | null, input: number, purpose: "chat" | "embedding" = "chat") =>
  call("2026-04-01", "9", { at, clientId, botId, appearanceId, purpose, inputTokens: input, outputTokens: input * 2 });

describe("tokenUsage", () => {
  const admin: Scope = { kind: "admin", userId: randomUUID() };
  const [one, two] = ["cli_tokens_1", "cli_tokens_2"];
  const asClient: Scope = { kind: "client", userId: randomUUID(), clientId: one };
  const since = new Date("2026-04-01T00:00:00Z");
  const until = new Date("2026-04-02T00:00:00Z");

  beforeAll(async () => {
    await seed(since, one, "tok_bot_1", "tok_app_1", 1);
    await seed(since, one, "tok_bot_1", "tok_app_2", 10);
    await seed(since, one, "tok_bot_2", null, 100, "embedding");
    await seed(until, one, "tok_bot_1", "tok_app_1", 1000);
    await seed(since, two, "tok_bot_3", "tok_app_3", 5);
    await seed(new Date(since.getTime() - 1), two, "tok_bot_3", "tok_app_3", 7000);
  });

  it("adds up every purpose per group from `since` to `until`, excluded, without any cost", async () => {
    expect(await tokenUsage(admin, { by: "client", since, until, ids: [one, two] })).toEqual({ [one]: tokens(111, 222), [two]: tokens(5, 10) });
    expect(await tokenUsage(admin, { by: "client", since, ids: [one] })).toEqual({ [one]: tokens(1111, 2222) });
    expect(await tokenUsage(admin, { by: "bot", since, until, ids: ["tok_bot_1", "tok_bot_2"] })).toEqual({
      tok_bot_1: tokens(11, 22),
      tok_bot_2: tokens(100, 200),
    });
    // Calls without an appearance come under the empty key when no ids are named.
    expect(await tokenUsage(asClient, { by: "appearance", since, until })).toEqual({
      tok_app_1: tokens(1, 2),
      tok_app_2: tokens(10, 20),
      "": tokens(100, 200),
    });
    expect(await tokenUsage(admin, { by: "appearance", since, until, botId: "tok_bot_1" })).toEqual({ tok_app_1: tokens(1, 2), tok_app_2: tokens(10, 20) });
  });

  it("counts only the client's own calls for a client, whatever it names", async () => {
    expect(await tokenUsage(asClient, { by: "client", since, ids: [one, two] })).toEqual({ [one]: tokens(1111, 2222) });
    expect(await tokenUsage(asClient, { by: "client", since, until })).toEqual({ [one]: tokens(111, 222) });
    expect(await tokenUsage(asClient, { by: "appearance", since, botId: "tok_bot_3" })).toEqual({});
    expect(await tokenUsage(admin, { by: "bot", since, ids: ["not an id"] })).toEqual({});
    // `clientId` keeps one client's calls, and never widens a client scope.
    expect(await tokenUsage(admin, { by: "bot", since, until, clientId: two })).toEqual({ tok_bot_3: tokens(5, 10) });
    expect(await tokenUsage(asClient, { by: "bot", since, until, clientId: two })).toEqual({});
    expect(await tokenUsage(admin, { by: "bot", since, clientId: "not an id" })).toEqual({});
  });
});
