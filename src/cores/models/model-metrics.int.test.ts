import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, type Scope } from "@/platform/domain";

import { botModelMetrics } from "./index";
import { mdlCalls } from "./schema";

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId = randomUUID()): Scope => ({ kind: "client", userId: randomUUID(), clientId });
const month = "2026-03-01";

beforeAll(() => runMigrations(url));
afterAll(() => closeDb());

let seeded = 0;
async function seed(botId: string, rows: Array<Partial<typeof mdlCalls.$inferInsert>>): Promise<void> {
  seeded += 1;
  const clientId = `cli_metrics_${seeded}`;
  const at = new Date("2026-03-10T12:00:00Z");
  await getDb()
    .insert(mdlCalls)
    .values(
      rows.map((row) => ({
        turnId: randomUUID(),
        step: 0,
        at,
        clientId,
        botId,
        purpose: "chat" as const,
        keyMode: "instance" as const,
        modelRequested: "openai/gpt-x",
        outcome: "completed" as const,
        costState: "known" as const,
        ...row,
      })),
    );
}

const rowAt = (at: string) => ({ at: new Date(at), costUsd: "0.001" });

describe("botModelMetrics", () => {
  it("aggregates a bot's UTC month by counted model across every purpose, with exact money and deterministic order", async () => {
    const bot = `bot_metrics_${randomUUID()}`;
    await seed(bot, [
      {
        modelRequested: "openai/gpt-x",
        modelUsed: "anthropic/claude-y",
        purpose: "chat",
        outcome: "completed",
        costState: "known",
        costUsd: "0.001",
        inputTokens: 10,
        outputTokens: 20,
        durationMs: 1000,
        firstTokenMs: 200,
      },
      {
        modelRequested: "openai/gpt-x",
        modelUsed: "anthropic/claude-y",
        purpose: "chat",
        outcome: "failed",
        errorCode: "http_503",
        costState: "unavailable",
        durationMs: 500,
      },
      {
        purpose: "embedding",
        modelRequested: "qwen/qwen3-embedding-8b",
        modelUsed: "Qwen/Qwen3-Embedding-8B",
        outcome: "completed",
        costState: "known",
        costUsd: "0.000001",
        inputTokens: 5,
        outputTokens: 0,
        durationMs: 200,
      },
      {
        purpose: "rerank",
        modelRequested: "cohere/rerank-4-fast",
        modelUsed: "rerank-v4.0-fast",
        outcome: "completed",
        costState: "unavailable",
        inputTokens: 140,
        outputTokens: 0,
        durationMs: 300,
      },
      {
        purpose: "analytics",
        modelRequested: "openai/gpt-x",
        modelUsed: "OpenAI/GPT-X",
        outcome: "completed",
        costState: "known",
        costUsd: "0.002",
        inputTokens: 5,
        outputTokens: 10,
        durationMs: 2000,
      },
    ]);
    // Another bot in the same month must not count.
    await seed(`bot_other_${randomUUID()}`, [{ costUsd: "9", outputTokens: 99, durationMs: 99 }]);

    const result = await botModelMetrics(admin, { botId: bot, month });
    expect(result.month).toBe(month);
    expect(result.byModel).toEqual([
      {
        model: "anthropic/claude-y",
        calls: 2,
        failed: 1,
        durationSamples: 2,
        firstTokenSamples: 1,
        meanDurationMs: 750,
        maxDurationMs: 1000,
        meanFirstTokenMs: 200,
        tokensPerSecond: 20,
        costUsd: "0.001000000000",
        costPerCallUsd: "0.000500000000",
        costComplete: false,
      },
      {
        model: "cohere/rerank-4-fast",
        calls: 1,
        failed: 0,
        durationSamples: 1,
        firstTokenSamples: 0,
        meanDurationMs: 300,
        maxDurationMs: 300,
        meanFirstTokenMs: null,
        tokensPerSecond: null,
        costUsd: null,
        costPerCallUsd: null,
        costComplete: false,
      },
      {
        model: "openai/gpt-x",
        calls: 1,
        failed: 0,
        durationSamples: 1,
        firstTokenSamples: 0,
        meanDurationMs: 2000,
        maxDurationMs: 2000,
        meanFirstTokenMs: null,
        tokensPerSecond: 5,
        costUsd: "0.002000000000",
        costPerCallUsd: "0.002000000000",
        costComplete: true,
      },
      {
        model: "qwen/qwen3-embedding-8b",
        calls: 1,
        failed: 0,
        durationSamples: 1,
        firstTokenSamples: 0,
        meanDurationMs: 200,
        maxDurationMs: 200,
        meanFirstTokenMs: null,
        tokensPerSecond: null,
        costUsd: "0.000001000000",
        costPerCallUsd: "0.000001000000",
        costComplete: true,
      },
    ]);
    expect(result.totals).toEqual({
      calls: 5,
      failed: 1,
      durationSamples: 5,
      firstTokenSamples: 1,
      meanDurationMs: 800,
      maxDurationMs: 2000,
      meanFirstTokenMs: 200,
      tokensPerSecond: 10,
      costUsd: "0.003001000000",
      costPerCallUsd: "0.000600200000",
      costComplete: false,
    });
  });

  it("uses the UTC window of the month", async () => {
    const bot = `bot_edges_${randomUUID()}`;
    await seed(bot, [
      rowAt("2026-02-28T23:59:59.999Z"),
      rowAt("2026-03-01T00:00:00.000Z"),
      rowAt("2026-03-31T23:59:59.999Z"),
      rowAt("2026-04-01T00:00:00.000Z"),
    ]);
    const result = await botModelMetrics(admin, { botId: bot, month });
    expect(result.totals).toMatchObject({ calls: 2, costUsd: "0.002000000000" });
  });

  it("counts old rows without timings in calls and cost, and does not treat an abort as an error", async () => {
    const bot = `bot_missing_${randomUUID()}`;
    await seed(bot, [
      { outcome: "completed", costState: "known", costUsd: "0.001", outputTokens: 100 },
      { outcome: "aborted", costState: "unavailable", durationMs: 100, outputTokens: 50 },
      { outcome: "failed", errorCode: "http_503", costState: "known", costUsd: "0.001", durationMs: 300, firstTokenMs: 50, outputTokens: 20 },
    ]);
    const result = await botModelMetrics(admin, { botId: bot, month });
    expect(result.byModel).toHaveLength(1);
    expect(result.totals).toEqual({
      calls: 3,
      failed: 1,
      durationSamples: 2,
      firstTokenSamples: 1,
      meanDurationMs: 200,
      maxDurationMs: 300,
      meanFirstTokenMs: 50,
      tokensPerSecond: null,
      costUsd: "0.002000000000",
      costPerCallUsd: "0.000666666667",
      costComplete: false,
    });
  });

  it("returns zeros and no models for an empty month or an unknown or malformed bot", async () => {
    for (const botId of [`bot_missing_${randomUUID()}`, "not a bot", "", "x".repeat(129), "a\u0000b"]) {
      expect(await botModelMetrics(admin, { botId, month })).toEqual({
        month,
        totals: {
          calls: 0,
          failed: 0,
          durationSamples: 0,
          firstTokenSamples: 0,
          meanDurationMs: null,
          maxDurationMs: null,
          meanFirstTokenMs: null,
          tokensPerSecond: null,
          costUsd: null,
          costPerCallUsd: null,
          costComplete: true,
        },
        byModel: [],
      });
    }
  });

  it("counts a zero duration as a latency sample but leaves it out of tokens per second", async () => {
    const bot = `bot_zero_duration_${randomUUID()}`;
    await seed(bot, [
      { outcome: "completed", costState: "known", costUsd: "0.001", outputTokens: 100, durationMs: 0 },
      { outcome: "completed", costState: "known", costUsd: "0.001", outputTokens: 50, durationMs: 500 },
    ]);
    const result = await botModelMetrics(admin, { botId: bot, month });
    expect(result.totals).toMatchObject({
      calls: 2,
      durationSamples: 2,
      meanDurationMs: 250,
      maxDurationMs: 500,
      tokensPerSecond: 100,
    });
  });

  it("normalizes a uuid bot id to lowercase and rejects an invalid month for the admin", async () => {
    const bot = randomUUID();
    await seed(bot, [{ costUsd: "0.001" }]);
    expect((await botModelMetrics(admin, { botId: bot.toUpperCase(), month })).totals.calls).toBe(1);
    await expect(botModelMetrics(admin, { botId: bot, month: "2026-03" })).rejects.toBeInstanceOf(InvalidInputError);
    await expect(botModelMetrics(admin, { botId: bot, month: "2026-13-01" })).rejects.toBeInstanceOf(InvalidInputError);
  });

  it("refuses a client scope before validating or reading anything", async () => {
    const bot = `bot_metrics_${randomUUID()}`;
    await seed(bot, [{ costUsd: "0.5" }]);
    await expect(botModelMetrics(asClient(), { botId: bot, month })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(botModelMetrics(asClient(), { botId: "not a bot", month: "not a month" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});
