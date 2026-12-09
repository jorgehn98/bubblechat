import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createDb } from "@/platform/db/client";
import { safeErrorCode } from "@/platform/db/errors";
import { runMigrations } from "@/platform/db/migrate";
import { listEvents } from "@/platform/events";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import { InvalidInputError } from "@/platform/domain";

import { MissingApiKeyError, ModelCallError, settleCallJob, usageByConversation } from "./index";
import { startChat } from "./internal/chat";
import type { ChatInput } from "./internal/input";
import { resolveCallWith } from "./internal/resolve";
import type { Transport } from "./internal/transport";
import { mdlCalls } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

// ---------------------------------------------------------------- fake OpenRouter

interface ChatRequest {
  body: Record<string, unknown>;
  authorization: string | undefined;
}

const chatRequests: ChatRequest[] = [];
const generations = new Map<string, { status: number; body: unknown; headers?: Record<string, string> }>();
let generationLookups = 0;
let answerChat: (res: ServerResponse) => void | Promise<void> = (res) => {
  res.writeHead(500).end();
};

const server = createServer(async (req, res) => {
  const body: Buffer[] = [];
  for await (const chunk of req) body.push(chunk as Buffer);
  const path = new URL(req.url ?? "/", "http://fake");
  if (req.method === "POST" && path.pathname === "/api/v1/chat/completions") {
    chatRequests.push({ body: JSON.parse(Buffer.concat(body).toString("utf8")), authorization: req.headers.authorization });
    await answerChat(res);
  } else if (req.method === "GET" && path.pathname === "/api/v1/generation") {
    generationLookups += 1;
    const answer = generations.get(path.searchParams.get("id") ?? "") ?? { status: 404, body: { error: { code: 404, message: "Not found" } } };
    const payload = typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body);
    res.writeHead(answer.status, { "content-type": "application/json", ...("headers" in answer ? answer.headers : {}) }).end(payload);
  } else {
    res.writeHead(404).end();
  }
});

let transport: Transport;

const writeEvent = (res: ServerResponse, data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);

/** A complete OpenRouter SSE answer: text deltas, a finish chunk and a usage chunk. */
function answerWith(options: { id: string; model: string; provider?: string; text: string[]; usage?: Record<string, number> }) {
  return (res: ServerResponse) => {
    const head = { id: options.id, model: options.model, ...(options.provider ? { provider: options.provider } : {}) };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const content of options.text) writeEvent(res, { ...head, choices: [{ index: 0, delta: { role: "assistant", content } }] });
    writeEvent(res, { ...head, choices: [{ index: 0, delta: { content: "" }, finish_reason: "stop" }] });
    writeEvent(res, { ...head, choices: [], usage: { prompt_tokens: 10, completion_tokens: 25, total_tokens: 35, ...options.usage } });
    res.end("data: [DONE]\n\n");
  };
}

// ---------------------------------------------------------------- helpers

let clients = 0;
function chatInput(overrides: Partial<ChatInput> = {}): ChatInput {
  clients += 1;
  return {
    clientId: `cli_${clients}`,
    botId: `bot_${clients}`,
    conversationId: `cnv_${clients}`,
    purpose: "chat",
    model: { primary: "openai/gpt-x" },
    instructions: "You are a helpful assistant.",
    messages: [{ role: "user", content: "Hola" }],
    ...overrides,
  };
}

const callRows = (turnId: string) => db.select().from(mdlCalls).where(eq(mdlCalls.turnId, turnId)).orderBy(asc(mdlCalls.step));

async function readAll(stream: ReadableStream<string>): Promise<string[]> {
  const parts: string[] = [];
  for await (const part of stream) parts.push(part);
  return parts;
}

async function settleJobs(turnId: string) {
  const rows = await db.execute<{ data: Record<string, unknown>; delayed: boolean }>(
    sql`select data, start_after > created_on as delayed from pgboss.job where name = ${settleCallJob.name} and data->>'turnId' = ${turnId}`,
  );
  return [...rows];
}

/** Captures console.error and console.warn while `run` runs, so a test can check nothing private was logged. */
async function capturingLogs<T>(run: () => Promise<T>): Promise<{ value: T; logged: string }> {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const value = await run();
    return { value, logged: JSON.stringify([...error.mock.calls, ...warn.mock.calls]) };
  } finally {
    error.mockRestore();
    warn.mockRestore();
  }
}

async function events(clientId: string) {
  const page = await listEvents({ clientId, limit: 20 }, db);
  return page.items.map(({ level, code, subjectType, subjectId, data }) => ({ level, code, subjectType, subjectId, data }));
}

beforeAll(async () => {
  await runMigrations(url);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  transport = { apiKey: "test-key", baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1` };
  registerJob(settleCallJob.name, async () => {}, settleCallJob.options);
  await startSender({ url });
});

afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await db.$client.end({ timeout: 5 });
});

// ---------------------------------------------------------------- streamChat

describe("streamChat", () => {
  it("streams the text and records the step with the cost OpenRouter reported", async () => {
    answerChat = answerWith({ id: "gen-cost-1", model: "openai/gpt-x", provider: "OpenAI", text: ["Hola", ", ", "mundo"], usage: { cost: 0.0015 } });
    const input = chatInput();
    const call = await startChat(input, { db, transport });

    expect(await readAll(call.textStream)).toEqual(["Hola", ", ", "mundo"]);
    expect(await call.done).toEqual({ turnId: call.turnId, outcome: "completed", text: "Hola, mundo" });

    const [row, ...others] = await callRows(call.turnId);
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      step: 0,
      clientId: input.clientId,
      botId: input.botId,
      conversationId: input.conversationId,
      purpose: "chat",
      keyMode: "instance",
      modelRequested: "openai/gpt-x",
      modelUsed: "openai/gpt-x",
      providerName: "OpenAI",
      generationId: "gen-cost-1",
      inputTokens: 10,
      outputTokens: 25,
      costUsd: "0.001500000000",
      outcome: "completed",
      costState: "known",
      errorCode: null,
    });
    expect(row?.settledAt).toBeInstanceOf(Date);
    expect(await settleJobs(call.turnId)).toEqual([]);
    expect(await events(input.clientId)).toEqual([]);
  });

  it("sends the key, the instructions, the fallbacks and data_collection deny, and zdr only when asked", async () => {
    answerChat = answerWith({ id: "gen-body-1", model: "openai/gpt-x", provider: "OpenAI", text: ["ok"], usage: { cost: 0.0001 } });
    const plain = await startChat(chatInput({ model: { primary: "openai/gpt-x", fallbacks: ["anthropic/claude-y", "google/gemini-z:free"] } }), { db, transport });
    await plain.done;
    const zdr = await startChat(chatInput({ privacy: { zdr: true }, maxOutputTokens: 300 }), { db, transport });
    await zdr.done;

    const [first, second] = chatRequests.slice(-2);
    expect(first?.authorization).toBe("Bearer test-key");
    expect(first?.body).toMatchObject({
      model: "openai/gpt-x",
      models: ["anthropic/claude-y", "google/gemini-z:free"],
      provider: { data_collection: "deny" },
      stream: true,
      messages: [
        { role: "system", content: [{ type: "text", text: "You are a helpful assistant." }] },
        { role: "user", content: "Hola" },
      ],
    });
    expect(first?.body.provider).not.toHaveProperty("zdr");
    expect(second?.body).toMatchObject({ provider: { data_collection: "deny", zdr: true }, max_tokens: 300 });
    expect(second?.body).not.toHaveProperty("models");
  });

  it("records the fallback model that answered next to the one requested", async () => {
    answerChat = answerWith({ id: "gen-fallback-1", model: "anthropic/claude-y", provider: "Anthropic", text: ["Hi"], usage: { cost: 0.002 } });
    const call = await startChat(chatInput({ model: { primary: "openai/gpt-x", fallbacks: ["anthropic/claude-y"] } }), { db, transport });
    await call.done;

    expect(await callRows(call.turnId)).toMatchObject([
      { modelRequested: "openai/gpt-x", modelUsed: "anthropic/claude-y", providerName: "Anthropic", costUsd: "0.002000000000" },
    ]);
  });

  it("leaves the cost pending and queues the resolve job when the stream has no cost; the job fills it", async () => {
    answerChat = answerWith({ id: "gen-nocost-1", model: "openai/gpt-x", provider: "OpenAI", text: ["Hola"] });
    const call = await startChat(chatInput(), { db, transport });
    expect(await call.done).toMatchObject({ outcome: "completed", text: "Hola" });

    expect(await callRows(call.turnId)).toMatchObject([{ generationId: "gen-nocost-1", costUsd: null, costState: "pending", outcome: "completed" }]);
    const jobs = await settleJobs(call.turnId);
    expect(jobs).toEqual([{ data: { turnId: call.turnId, step: 0, generationId: "gen-nocost-1" }, delayed: true }]);

    generations.set("gen-nocost-1", {
      status: 200,
      body: { data: { id: "gen-nocost-1", model: "openai/gpt-x", provider_name: "OpenAI", total_cost: 0.0000012, native_tokens_prompt: 12, native_tokens_completion: 30 } },
    });
    await resolveCallWith(jobs[0]?.data as Record<string, string | number>, { db, transport });
    expect(await callRows(call.turnId)).toMatchObject([
      { costUsd: "0.000001200000", costState: "known", inputTokens: 10, outputTokens: 25, outcome: "completed" },
    ]);
  });

  it("never invents the provider: it stays null until /generation fills it, without touching settled data", async () => {
    answerChat = answerWith({ id: "gen-noprov-1", model: "openai/gpt-x", text: ["Hola"], usage: { cost: 0.0015 } });
    const call = await startChat(chatInput(), { db, transport });
    await call.done;

    expect(await callRows(call.turnId)).toMatchObject([{ providerName: null, costUsd: "0.001500000000", costState: "known" }]);
    const [job] = await settleJobs(call.turnId);
    expect(job?.data).toEqual({ turnId: call.turnId, step: 0, generationId: "gen-noprov-1" });

    // Different figures on purpose: what settlement already wrote must win.
    generations.set("gen-noprov-1", {
      status: 200,
      body: { data: { model: "openai/gpt-x-2", provider_name: "Together", total_cost: 0.9, native_tokens_prompt: 99, native_tokens_completion: 99 } },
    });
    await resolveCallWith(job?.data as Record<string, string | number>, { db, transport });
    const settled = await callRows(call.turnId);
    expect(settled).toMatchObject([
      { providerName: "Together", modelUsed: "openai/gpt-x", costUsd: "0.001500000000", inputTokens: 10, outputTokens: 25, costState: "known" },
    ]);

    // Idempotent: a repeated job neither calls OpenRouter again nor changes the row.
    const lookups = generationLookups;
    await resolveCallWith(job?.data as Record<string, string | number>, { db, transport });
    expect(generationLookups).toBe(lookups);
    expect(await callRows(call.turnId)).toEqual(settled);
  });

  it("errors the stream with a safe code when OpenRouter refuses the call, and records the failure", async () => {
    answerChat = (res) => {
      res
        .writeHead(404, { "content-type": "application/json" })
        .end(JSON.stringify({ error: { code: 404, message: "No allowed providers are available for the selected model (prompt: call Ana)" } }));
    };
    const input = chatInput({ privacy: { zdr: true }, messages: [{ role: "user", content: "Soy Ana, llámame al 600 000 000" }] });
    const { value: call, logged } = await capturingLogs(async () => {
      const started = await startChat(input, { db, transport });
      const failure = await readAll(started.textStream).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ModelCallError);
      expect(failure).toMatchObject({ code: "http_404", message: "Model call failed: http_404" });
      expect(await started.done).toEqual({ turnId: started.turnId, outcome: "failed", text: "" });
      return started;
    });
    expect(logged).toContain(`Model call ${call.turnId} stream error: http_404`);
    expect(logged).not.toMatch(/Ana|600 000|helpful assistant|allowed providers/);

    expect(await callRows(call.turnId)).toMatchObject([
      { outcome: "failed", errorCode: "http_404", costState: "unavailable", generationId: null, costUsd: null },
    ]);
    expect(await events(input.clientId)).toEqual([
      { level: "error", code: "models.call_failed", subjectType: "model_call", subjectId: call.turnId, data: { botId: input.botId, step: 0, errorCode: "http_404" } },
    ]);
  });

  it("delivers every delta received before an error sent inside the stream, then fails and queues the cost lookup", async () => {
    answerChat = (res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      writeEvent(res, { id: "gen-midfail-1", model: "openai/gpt-x", choices: [{ index: 0, delta: { content: "Ho" } }] });
      writeEvent(res, { id: "gen-midfail-1", model: "openai/gpt-x", choices: [{ index: 0, delta: { content: "la" } }] });
      writeEvent(res, { id: "gen-midfail-1", model: "openai/gpt-x", error: { code: 502, message: "Provider returned error: Ana" }, choices: [] });
      res.end("data: [DONE]\n\n");
    };
    const { value: call, logged } = await capturingLogs(async () => {
      const started = await startChat(chatInput(), { db, transport });
      // Nothing is read until the call has ended: the deltas must still all arrive before the error.
      expect(await started.done).toMatchObject({ outcome: "failed", text: "Hola" });
      return started;
    });
    expect(logged).not.toContain("Ana");

    const reader = call.textStream.getReader();
    expect(await reader.read()).toEqual({ done: false, value: "Ho" });
    expect(await reader.read()).toEqual({ done: false, value: "la" });
    const failure = await reader.read().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ModelCallError);
    expect(failure).toMatchObject({ code: "upstream_502" });
    expect(await callRows(call.turnId)).toMatchObject([{ outcome: "failed", errorCode: "upstream_502", generationId: "gen-midfail-1", costState: "pending" }]);
    expect(await settleJobs(call.turnId)).toHaveLength(1);
  });

  it("fails on a chunk that is not valid OpenRouter output without logging its content", async () => {
    answerChat = (res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      writeEvent(res, { id: "gen-badchunk-1", model: "openai/gpt-x", choices: [{ index: 0, delta: { content: "Hi" } }] });
      writeEvent(res, { id: 7, choices: "call Ana back" });
      res.end("data: [DONE]\n\n");
    };
    const { value: result, logged } = await capturingLogs(async () => {
      const call = await startChat(chatInput(), { db, transport });
      await readAll(call.textStream).catch(() => {});
      return call.done;
    });
    expect(result).toMatchObject({ outcome: "failed", text: "Hi" });
    expect(logged).not.toContain("Ana");
    expect(await callRows(result.turnId)).toMatchObject([{ outcome: "failed", errorCode: expect.stringMatching(/^[A-Za-z0-9_.-]+$/) }]);
  });

  it("drops upstream values that do not fit their columns instead of failing the record", async () => {
    answerChat = answerWith({
      id: `gen-${"a".repeat(200)}`,
      model: "openai/gpt-x\u0007",
      provider: "P".repeat(201),
      text: ["Hola"],
      usage: { cost: 5_000_000, prompt_tokens: 3_000_000_000 },
    });
    const input = chatInput();
    const call = await startChat(input, { db, transport });
    expect(await call.done).toMatchObject({ outcome: "completed", text: "Hola" });

    expect(await callRows(call.turnId)).toMatchObject([
      { generationId: null, modelUsed: null, providerName: null, inputTokens: null, outputTokens: 25, costUsd: null, costState: "unavailable", outcome: "completed" },
    ]);
    expect((await events(input.clientId)).map((event) => event.code)).toEqual(["models.cost_unavailable"]);
  });

  it("aborts the upstream request when the consumer cancels mid-stream and records the call as aborted", async () => {
    let upstreamClosed!: () => void;
    const closed = new Promise<void>((resolve) => (upstreamClosed = resolve));
    answerChat = async (res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      writeEvent(res, { id: "gen-cancel-1", model: "openai/gpt-x", provider: "OpenAI", choices: [{ index: 0, delta: { content: "Hola" } }] });
      await new Promise((resolve) => res.on("close", resolve));
      upstreamClosed();
    };
    const call = await startChat(chatInput(), { db, transport });

    const reader = call.textStream.getReader();
    expect(await reader.read()).toEqual({ done: false, value: "Hola" });
    await reader.cancel();
    await closed;

    expect(await call.done).toEqual({ turnId: call.turnId, outcome: "aborted", text: "Hola" });
    expect(await callRows(call.turnId)).toMatchObject([
      { outcome: "aborted", generationId: "gen-cancel-1", modelUsed: "openai/gpt-x", providerName: "OpenAI", costState: "pending", errorCode: null },
    ]);
    expect(await settleJobs(call.turnId)).toHaveLength(1);
  });

  it("stops when the caller's abort signal fires and closes the text stream", async () => {
    let upstreamClosed!: () => void;
    const closed = new Promise<void>((resolve) => (upstreamClosed = resolve));
    answerChat = async (res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      writeEvent(res, { id: "gen-signal-1", model: "openai/gpt-x", choices: [{ index: 0, delta: { content: "Hola" } }] });
      await new Promise((resolve) => res.on("close", resolve));
      upstreamClosed();
    };
    const controller = new AbortController();
    const call = await startChat(chatInput({ abortSignal: controller.signal }), { db, transport });

    const reader = call.textStream.getReader();
    expect(await reader.read()).toEqual({ done: false, value: "Hola" });
    controller.abort();
    expect(await reader.read()).toEqual({ done: true, value: undefined });
    await closed;
    expect(await call.done).toMatchObject({ outcome: "aborted", text: "Hola" });
    expect(await callRows(call.turnId)).toMatchObject([{ outcome: "aborted", generationId: "gen-signal-1" }]);
  });

  it("records a cancellation before the first chunk without a cost warning", async () => {
    const controller = new AbortController();
    controller.abort();
    const input = chatInput({ abortSignal: controller.signal });
    const call = await startChat(input, { db, transport });
    expect(await call.done).toMatchObject({ outcome: "aborted", text: "" });
    expect(await callRows(call.turnId)).toMatchObject([{ outcome: "aborted", costState: "unavailable", generationId: null }]);
    expect(await events(input.clientId)).toEqual([]);
  });

  describe("when the settlement write fails", () => {
    // A test-only trigger: the pre-insert succeeds, the settlement update fails.
    beforeAll(async () => {
      await db.execute(sql`create function mdl_test_block_update() returns trigger language plpgsql as $$
        begin raise exception 'settlement blocked'; end $$`);
      await db.execute(sql`create trigger mdl_test_block_update before update on mdl_calls for each row
        when (old.bot_id like 'bot_blocked%') execute function mdl_test_block_update()`);
    });
    afterAll(async () => {
      await db.execute(sql`drop trigger mdl_test_block_update on mdl_calls`);
      await db.execute(sql`drop function mdl_test_block_update()`);
    });

    it("still delivers all the text, records an event and queues the resolve job", async () => {
      answerChat = answerWith({ id: "gen-blocked-1", model: "openai/gpt-x", provider: "OpenAI", text: ["Hola", " mundo"], usage: { cost: 0.0015 } });
      const input = chatInput({ botId: "bot_blocked_1" });
      const call = await startChat(input, { db, transport });

      expect(await readAll(call.textStream)).toEqual(["Hola", " mundo"]);
      expect(await call.done).toEqual({ turnId: call.turnId, outcome: "completed", text: "Hola mundo" });
      expect(await callRows(call.turnId)).toMatchObject([{ outcome: "started", costState: "pending", generationId: null }]);
      expect(await events(input.clientId)).toEqual([
        { level: "error", code: "models.record_failed", subjectType: "model_call", subjectId: call.turnId, data: { botId: "bot_blocked_1", errorCode: "P0001" } },
      ]);
      expect((await settleJobs(call.turnId)).map((job) => job.data)).toEqual([{ turnId: call.turnId, step: 0, generationId: "gen-blocked-1" }]);
    });

    it("logs only ids and codes when the job cannot be queued either", async () => {
      answerChat = answerWith({ id: "gen-blocked-2", model: "openai/gpt-x", text: ["Hola Ana"], usage: { cost: 0.0015 } });
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      await stopWorker({ timeoutMs: 5_000 });
      try {
        const call = await startChat(chatInput({ botId: "bot_blocked_2" }), { db, transport });
        expect(await call.done).toMatchObject({ outcome: "completed", text: "Hola Ana" });
        expect(logged).toHaveBeenCalledWith(`Model call ${call.turnId} step 0 could not be queued for settlement: Error`);
        expect(JSON.stringify(logged.mock.calls)).not.toContain("Ana");
      } finally {
        logged.mockRestore();
        await startSender({ url });
      }
    });
  });

  it("calls nothing when the first record cannot be written", async () => {
    const broken = createDb(url.replace(/\/[^/]+$/, "/bubblechat_missing_database"), { max: 1 });
    const requests = chatRequests.length;
    try {
      const error = await startChat(chatInput(), { db: broken, transport }).catch((caught: unknown) => caught);
      expect(safeErrorCode(error)).toBe("3D000");
      expect(chatRequests).toHaveLength(requests);
    } finally {
      await broken.$client.end({ timeout: 5 });
    }
  });

  it("refuses without an API key before writing or calling anything", async () => {
    const input = chatInput();
    const requests = chatRequests.length;
    await expect(startChat(input, { db, transport: { ...transport, apiKey: undefined } })).rejects.toBeInstanceOf(MissingApiKeyError);
    expect(chatRequests).toHaveLength(requests);
    expect(await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, input.clientId))).toEqual([]);
  });
});

// ---------------------------------------------------------------- resolveCall

/** A completed call whose cost is still pending. */
async function pendingCall(generationId: string, provider: string | null = "OpenAI") {
  answerChat = answerWith({ id: generationId, model: "openai/gpt-x", provider: provider ?? undefined, text: ["Hola"] });
  const input = chatInput();
  const call = await startChat(input, { db, transport });
  await call.done;
  return { input, payload: { turnId: call.turnId, step: 0, generationId } };
}

describe("resolveCall", () => {
  it("throws while the generation is not ready, so the job is retried", async () => {
    const { payload } = await pendingCall("gen-notready-1");
    await expect(resolveCallWith(payload, { db, transport })).rejects.toMatchObject({ code: "http_404" });
    expect(await callRows(payload.turnId)).toMatchObject([{ costState: "pending" }]);
  });

  it("marks the cost unavailable with a warning on another client error instead of retrying", async () => {
    const { input, payload } = await pendingCall("gen-denied-1");
    generations.set("gen-denied-1", { status: 403, body: { error: { code: 403, message: "Forbidden" } } });
    await resolveCallWith(payload, { db, transport });

    expect(await callRows(payload.turnId)).toMatchObject([{ costState: "unavailable", costUsd: null, outcome: "completed" }]);
    expect(await events(input.clientId)).toEqual([
      { level: "warn", code: "models.cost_unavailable", subjectType: "model_call", subjectId: payload.turnId, data: { botId: input.botId, step: 0, errorCode: "http_403" } },
    ]);
  });

  it("only moves the cost state forward across duplicate jobs, with a known cost always winning", async () => {
    // No provider anywhere, so the row never looks complete and every job looks it up.
    const { payload } = await pendingCall("gen-twice-1", null);
    const forbidden = { status: 403, body: { error: { code: 403, message: "Forbidden" } } };

    generations.set("gen-twice-1", forbidden);
    await resolveCallWith(payload, { db, transport });
    expect(await callRows(payload.turnId)).toMatchObject([{ costState: "unavailable", costUsd: null }]);

    generations.set("gen-twice-1", { status: 200, body: { data: { model: "openai/gpt-x", total_cost: 0.0007 } } });
    await resolveCallWith(payload, { db, transport });
    generations.set("gen-twice-1", forbidden);
    await resolveCallWith(payload, { db, transport });
    expect(await callRows(payload.turnId)).toMatchObject([{ costState: "known", costUsd: "0.000700000000", providerName: null }]);
  });

  it("creates a later step's row from step 0's attribution", async () => {
    const { input, payload } = await pendingCall("gen-step0-1");
    generations.set("gen-step1-1", { status: 200, body: { data: { model: "openai/gpt-x", provider_name: "OpenAI", total_cost: 0.00042, tokens_prompt: 5, tokens_completion: 7 } } });
    await resolveCallWith({ turnId: payload.turnId, step: 1, generationId: "gen-step1-1" }, { db, transport });

    expect((await callRows(payload.turnId))[1]).toMatchObject({
      step: 1,
      clientId: input.clientId,
      botId: input.botId,
      conversationId: input.conversationId,
      purpose: "chat",
      keyMode: "instance",
      modelRequested: "openai/gpt-x",
      generationId: "gen-step1-1",
      providerName: "OpenAI",
      inputTokens: 5,
      outputTokens: 7,
      costUsd: "0.000420000000",
      costState: "known",
      outcome: "started",
    });
  });

  it("ignores a job whose generation id is not the one the step recorded", async () => {
    const { payload } = await pendingCall("gen-mine-1");
    const before = await callRows(payload.turnId);
    const lookups = generationLookups;
    const { logged } = await capturingLogs(() => resolveCallWith({ ...payload, generationId: "gen-other-1" }, { db, transport }));
    expect(generationLookups).toBe(lookups);
    expect(logged).toContain(`Model call ${payload.turnId} step 0 belongs to another generation`);
    expect(await callRows(payload.turnId)).toEqual(before);
  });

  it("never follows a redirect with the key", async () => {
    const { payload } = await pendingCall("gen-redirect-1");
    generations.set("gen-redirect-1", { status: 302, body: {}, headers: { location: `${transport.baseURL}/generation?id=gen-elsewhere-1` } });
    generations.set("gen-elsewhere-1", { status: 200, body: { data: { total_cost: 0.5 } } });
    const lookups = generationLookups;
    await expect(resolveCallWith(payload, { db, transport })).rejects.toThrow("fetch failed");
    expect(generationLookups).toBe(lookups + 1);
    expect(await callRows(payload.turnId)).toMatchObject([{ costState: "pending", costUsd: null }]);
  });

  it("retries a malformed answer and fills only the valid fields of a usable one", async () => {
    const { payload } = await pendingCall("gen-shape-1", null);
    generations.set("gen-shape-1", { status: 200, body: "<html>maintenance</html>" });
    await expect(resolveCallWith(payload, { db, transport })).rejects.toMatchObject({ code: "generation_invalid" });
    generations.set("gen-shape-1", { status: 200, body: { data: { total_cost: "0.1" } } });
    await expect(resolveCallWith(payload, { db, transport })).rejects.toMatchObject({ code: "generation_invalid" });

    generations.set("gen-shape-1", { status: 200, body: { data: { total_cost: 0.0003, provider_name: 42, model: "x".repeat(300) } } });
    await resolveCallWith(payload, { db, transport });
    expect(await callRows(payload.turnId)).toMatchObject([{ costState: "known", costUsd: "0.000300000000", providerName: null, modelUsed: "openai/gpt-x" }]);
  });

  it("marks a cost that does not fit the column as unavailable", async () => {
    const { input, payload } = await pendingCall("gen-huge-1");
    generations.set("gen-huge-1", { status: 200, body: { data: { total_cost: 2_000_000 } } });
    await resolveCallWith(payload, { db, transport });
    expect(await callRows(payload.turnId)).toMatchObject([{ costState: "unavailable", costUsd: null }]);
    expect((await events(input.clientId)).map((event) => event.data)).toEqual([{ botId: input.botId, step: 0, errorCode: "cost_out_of_range" }]);
  });

  it("rejects a payload that is not a generation id", async () => {
    const { payload } = await pendingCall("gen-payload-1");
    const lookups = generationLookups;
    await expect(resolveCallWith({ ...payload, generationId: "../keys" }, { db, transport })).rejects.toThrow("generationId");
    expect(generationLookups).toBe(lookups);
  });
});
// ---------------------------------------------------------------- usageByConversation

describe("usageByConversation", () => {
  const admin = { kind: "admin", userId: "11111111-1111-4111-8111-111111111111" } as const;
  const client = { kind: "client", userId: "22222222-2222-4222-8222-222222222222", clientId: "33333333-3333-4333-8333-333333333333" } as const;
  let seeded = 0;

  async function seed(conversationId: string | null, rows: Partial<typeof mdlCalls.$inferInsert>[]): Promise<void> {
    seeded += 1;
    await db.insert(mdlCalls).values(
      rows.map((row, step) => ({
        turnId: crypto.randomUUID(),
        step,
        clientId: `cli_usage_${seeded}`,
        botId: `bot_usage_${seeded}`,
        conversationId,
        purpose: "chat" as const,
        keyMode: "instance" as const,
        modelRequested: "openai/gpt-x",
        outcome: "completed" as const,
        costState: "known" as const,
        ...row,
      })),
    );
  }

  it("sums cost as exact text, and tokens, over every purpose", async () => {
    await seed("cnv_usage_sum", [
      { costUsd: "0.000000000001", inputTokens: 10, outputTokens: 5, modelUsed: "openai/gpt-x" },
      { costUsd: "0.1", inputTokens: 20, outputTokens: null, modelUsed: "openai/gpt-x", purpose: "analytics" },
    ]);
    const usage = (await usageByConversation(admin, ["cnv_usage_sum"])).get("cnv_usage_sum");
    expect(usage).toEqual({
      calls: 2,
      costUsd: "0.100000000001",
      costComplete: true,
      inputTokens: 30,
      outputTokens: 5,
      models: ["openai/gpt-x"],
    });
  });

  it("ignores a pending cost, marks the total incomplete and lists each model once, sorted", async () => {
    await seed("cnv_usage_partial", [
      { costUsd: "0.25", modelUsed: "openai/gpt-x" },
      { costUsd: "9", costState: "pending", modelUsed: "anthropic/claude-x" },
      { costUsd: null, costState: "unavailable", modelUsed: null, modelRequested: "google/gemini-x" },
      { costUsd: "0.5", modelUsed: "openai/gpt-x" },
    ]);
    const usage = (await usageByConversation(admin, ["cnv_usage_partial"])).get("cnv_usage_partial");
    expect(usage).toMatchObject({ calls: 4, costUsd: "0.750000000000", costComplete: false });
    expect(usage?.models).toEqual(["anthropic/claude-x", "google/gemini-x", "openai/gpt-x"]);
  });

  it("has no cost when no row is known, and zero tokens when none were reported", async () => {
    await seed("cnv_usage_none", [{ costUsd: null, costState: "pending", inputTokens: null, outputTokens: null }]);
    expect((await usageByConversation(admin, ["cnv_usage_none"])).get("cnv_usage_none")).toMatchObject({
      calls: 1,
      costUsd: null,
      costComplete: false,
      inputTokens: 0,
      outputTokens: 0,
    });
  });

  it("keeps conversations apart and leaves out unknown ones, malformed ids and erased conversations", async () => {
    await seed("cnv_usage_a", [{ costUsd: "1" }]);
    await seed("cnv_usage_b", [{ costUsd: "2" }]);
    await seed(null, [{ costUsd: "5" }]);
    const usage = await usageByConversation(admin, ["cnv_usage_a", "cnv_usage_b", "cnv_usage_missing", "has spaces", "", "x".repeat(200), "' or 1=1 --"]);
    expect([...usage.keys()].toSorted()).toEqual(["cnv_usage_a", "cnv_usage_b"]);
    expect(usage.get("cnv_usage_a")?.costUsd).toBe("1.000000000000");
    expect(usage.get("cnv_usage_b")?.costUsd).toBe("2.000000000000");
  });

  it("answers an empty list with an empty map", async () => {
    expect((await usageByConversation(admin, [])).size).toBe(0);
    expect((await usageByConversation(admin, ["not an id"])).size).toBe(0);
  });

  it("refuses a client scope before reading anything", async () => {
    await seed("cnv_usage_secret", [{ costUsd: "3" }]);
    await expect(usageByConversation(client, ["cnv_usage_secret"])).rejects.toMatchObject({ code: "forbidden" });
  });

  it("accepts 100 ids and rejects more", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `cnv_usage_many_${i}`);
    expect((await usageByConversation(admin, ids.slice(0, 100))).size).toBe(0);
    await expect(usageByConversation(admin, ids)).rejects.toBeInstanceOf(InvalidInputError);
  });
});
