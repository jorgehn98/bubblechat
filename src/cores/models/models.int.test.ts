import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import type { streamText } from "ai";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { z } from "zod";

import { createDb } from "@/platform/db/client";
import { safeErrorCode } from "@/platform/db/errors";
import { runMigrations } from "@/platform/db/migrate";
import { listEvents } from "@/platform/events";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import { InvalidInputError } from "@/platform/domain";
import { InvalidRecordError } from "@/platform/events/codes";

import { callsOfConversation, MissingApiKeyError, ModelCallError, settleCallJob, usageByConversation } from "./index";
import { upsertCalls } from "./internal/calls";
import { startChat } from "./internal/chat";
import { startEmbed } from "./internal/embed";
import type { ChatInput, EmbedInput, ToolSpec } from "./internal/input";
import { resolveCallWith } from "./internal/resolve";
import type { Transport } from "./internal/transport";
import { mdlBotCaps, mdlCalls } from "./schema";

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
const embedRequests: ChatRequest[] = [];
let answerEmbed: (res: ServerResponse) => void = (res) => {
  res.writeHead(500).end();
};

const server = createServer(async (req, res) => {
  const body: Buffer[] = [];
  for await (const chunk of req) body.push(chunk as Buffer);
  const path = new URL(req.url ?? "/", "http://fake");
  if (req.method === "POST" && path.pathname === "/api/v1/chat/completions") {
    chatRequests.push({ body: JSON.parse(Buffer.concat(body).toString("utf8")), authorization: req.headers.authorization });
    await answerChat(res);
  } else if (req.method === "POST" && path.pathname === "/api/v1/embeddings") {
    embedRequests.push({ body: JSON.parse(Buffer.concat(body).toString("utf8")), authorization: req.headers.authorization });
    answerEmbed(res);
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

interface ToolCallChunk {
  id: string;
  name: string;
  args: unknown;
}

/** One model step that may say something and then asks for tools, in the chat completions SSE format. */
function answerWithTools(options: { id: string; text?: string; calls: ToolCallChunk[]; usage?: Record<string, number>; finish?: string }) {
  return (res: ServerResponse) => {
    const head = { id: options.id, model: "openai/gpt-x", provider: "OpenAI" };
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (options.text) writeEvent(res, { ...head, choices: [{ index: 0, delta: { role: "assistant", content: options.text } }] });
    const tool_calls = options.calls.map(({ id, name, args }, index) => ({
      index,
      id,
      type: "function",
      function: { name, arguments: JSON.stringify(args) },
    }));
    writeEvent(res, { ...head, choices: [{ index: 0, delta: { role: "assistant", content: "", tool_calls } }] });
    writeEvent(res, { ...head, choices: [{ index: 0, delta: { content: "" }, finish_reason: options.finish ?? "tool_calls" }] });
    writeEvent(res, { ...head, choices: [], usage: { prompt_tokens: 10, completion_tokens: 25, total_tokens: 35, cost: 0.001, ...options.usage } });
    res.end("data: [DONE]\n\n");
  };
}

/** A model that keeps asking for the tool, until the request forbids it (tool_choice "none") and it has to answer in text. */
function keepsAskingForTools(id: string, args: unknown) {
  answerChat = (res) => {
    const forbidden = chatRequests.at(-1)?.body.tool_choice === "none";
    return forbidden
      ? answerWith({ id: `${id}-final`, model: "openai/gpt-x", provider: "OpenAI", text: ["Sin más datos."], usage: { cost: 0.001 } })(res)
      : answerWithTools({ id, calls: [{ id: "call_loop", name: "lookup", args }] })(res);
  };
}

/** Answers the chat requests one after the other with the given answers; the last one repeats. */
function answerInOrder(answers: ((res: ServerResponse) => void)[]) {
  let next = 0;
  answerChat = (res) => answers[Math.min(next++, answers.length - 1)]?.(res);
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

/** A clock that advances by a fixed step on each read, so measured times are positive and deterministic. */
function tickingClock(step = 10, start = 1_000): () => number {
  let current = start;
  return () => {
    const value = current;
    current += step;
    return value;
  };
}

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
  transport = { apiKey: "test-key", baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`, keyMode: "instance" };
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
    expect(await call.done).toEqual({ turnId: call.turnId, outcome: "completed", text: "Hola, mundo", finishReason: "stop", model: "openai/gpt-x" });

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
    const zdr = await startChat(chatInput({ privacy: { zdr: true } }), { db, transport });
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
    expect(second?.body).toMatchObject({ provider: { data_collection: "deny", zdr: true } });
    expect(second?.body).not.toHaveProperty("models");
  });

  it("pins the bot's provider for every model of the request, preferred or alone, next to the data policy (MDL-D27)", async () => {
    answerChat = answerWith({ id: "gen-provider-1", model: "openai/gpt-x", provider: "DeepInfra", text: ["ok"], usage: { cost: 0.0001 } });
    const fallbacks = ["anthropic/claude-y"];
    await (await startChat(chatInput({ model: { primary: "openai/gpt-x", fallbacks, provider: { slug: "deepinfra/fp4", only: false } } }), { db, transport })).done;
    await (await startChat(chatInput({ model: { primary: "openai/gpt-x", fallbacks, provider: { slug: "deepinfra", only: true } }, privacy: { zdr: true } }), { db, transport })).done;
    await (await startChat(chatInput({ model: { primary: "openai/gpt-x", fallbacks } }), { db, transport })).done;

    const [prefer, only, none] = chatRequests.slice(-3).map((request) => request.body);
    expect(prefer).toMatchObject({ models: fallbacks, session_id: expect.any(String), cache_control: { type: "ephemeral" } });
    expect(prefer?.provider).toEqual({ data_collection: "deny", order: ["deepinfra/fp4"] });
    expect(only?.provider).toEqual({ data_collection: "deny", zdr: true, only: ["deepinfra"] });
    // Without one, exactly what was sent before.
    expect(none?.provider).toEqual({ data_collection: "deny" });
  });

  it("refuses a provider that is not an OpenRouter slug before calling anything", async () => {
    const before = chatRequests.length;
    for (const slug of ["", "DeepInfra", "deep infra", "a/b/c", "-x", "x".repeat(65)]) {
      await expect(startChat(chatInput({ model: { primary: "openai/gpt-x", provider: { slug, only: false } } }), { db, transport })).rejects.toThrow("model.provider.slug: must be an OpenRouter provider slug");
    }
    expect(chatRequests.length).toBe(before);
  });

  it("sends neither an output limit nor reasoning unless the call asks for them (BOT-D12)", async () => {
    answerChat = answerWith({ id: "gen-plain-1", model: "openai/gpt-x", provider: "OpenAI", text: ["ok"], usage: { cost: 0.0001 } });
    await (await startChat(chatInput(), { db, transport })).done;
    const body = chatRequests.at(-1)?.body;
    for (const key of ["max_tokens", "max_completion_tokens", "reasoning", "include_reasoning"]) expect(body).not.toHaveProperty(key);
  });

  it("asks OpenRouter to compress a conversation that does not fit the model, and to nothing else (AGT-D4)", async () => {
    answerChat = answerWith({ id: "gen-compress-1", model: "openai/gpt-x", provider: "OpenAI", text: ["ok"], usage: { cost: 0.0001 } });
    await (await startChat(chatInput(), { db, transport })).done;
    expect(chatRequests.at(-1)?.body).toMatchObject({ plugins: [{ id: "context-compression" }] });
  });

  it("keys OpenRouter's sticky routing on the conversation and asks for automatic prompt caching (MDL-D26)", async () => {
    answerChat = answerWith({ id: "gen-cache-1", model: "openai/gpt-x", provider: "OpenAI", text: ["ok"], usage: { cost: 0.0001 } });
    const input = chatInput();
    await (await startChat(input, { db, transport })).done;
    expect(chatRequests.at(-1)?.body).toMatchObject({ session_id: input.conversationId, cache_control: { type: "ephemeral" } });
  });

  it("sends no session when the call belongs to no conversation", async () => {
    answerChat = answerWith({ id: "gen-nosession-1", model: "openai/gpt-x", provider: "OpenAI", text: ["ok"], usage: { cost: 0.0001 } });
    await (await startChat(chatInput({ conversationId: undefined }), { db, transport })).done;
    expect(chatRequests.at(-1)?.body).not.toHaveProperty("session_id");
  });

  it("sends the output limit as max_tokens when the call has one", async () => {
    answerChat = answerWith({ id: "gen-limit-1", model: "openai/gpt-x", provider: "OpenAI", text: ["ok"], usage: { cost: 0.0001 } });
    await (await startChat(chatInput({ maxOutputTokens: 300 }), { db, transport })).done;
    expect(chatRequests.at(-1)?.body).toMatchObject({ max_tokens: 300 });
  });

  it.each(["max", "xhigh", "high", "medium", "low", "minimal", "none"] as const)("sends reasoning.effort %s exactly as given", async (effort) => {
    answerChat = answerWith({ id: `gen-effort-${effort}`, model: "openai/gpt-x", provider: "OpenAI", text: ["ok"], usage: { cost: 0.0001 } });
    await (await startChat(chatInput({ reasoningEffort: effort }), { db, transport })).done;
    expect(chatRequests.at(-1)?.body).toMatchObject({ reasoning: { effort } });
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

  it("records the exact duration and first text of a chat step", async () => {
    let now = 1_000;
    answerChat = (res) => {
      now = 1_250;
      answerWith({ id: "gen-timing-1", model: "openai/gpt-x", provider: "OpenAI", text: ["Hola", " mundo"], usage: { cost: 0.001 } })(res);
    };
    const call = await startChat(chatInput(), { db, transport, now: () => now });
    await call.done;

    expect(await callRows(call.turnId)).toMatchObject([{ durationMs: 250, firstTokenMs: 250 }]);
  });

  it("records zero duration without a first token when the call is aborted before any text", async () => {
    const controller = new AbortController();
    controller.abort();
    const call = await startChat(chatInput({ abortSignal: controller.signal }), { db, transport, now: () => 1_000 });
    await call.done;

    expect(await callRows(call.turnId)).toMatchObject([{ outcome: "aborted", durationMs: 0, firstTokenMs: null }]);
  });

  it("records a synchronous stream failure with its duration and no first token", async () => {
    let now = 1_000;
    const stream = (() => {
      now = 1_350;
      throw new Error("sync boom");
    }) as unknown as typeof streamText;
    const input = chatInput();
    await expect(startChat(input, { db, transport, now: () => now, stream })).rejects.toBeInstanceOf(ModelCallError);
    const [row] = await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, input.clientId));
    expect(row).toMatchObject({ outcome: "failed", durationMs: 350, firstTokenMs: null });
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
      expect(await started.done).toEqual({ turnId: started.turnId, outcome: "failed", text: "", finishReason: null, model: null });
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
    let now = 1_000;
    answerChat = (res) => {
      now = 1_120;
      res.writeHead(200, { "content-type": "text/event-stream" });
      writeEvent(res, { id: "gen-midfail-1", model: "openai/gpt-x", choices: [{ index: 0, delta: { content: "Ho" } }] });
      writeEvent(res, { id: "gen-midfail-1", model: "openai/gpt-x", choices: [{ index: 0, delta: { content: "la" } }] });
      writeEvent(res, { id: "gen-midfail-1", model: "openai/gpt-x", error: { code: 502, message: "Provider returned error: Ana" }, choices: [] });
      res.end("data: [DONE]\n\n");
    };
    const { value: call, logged } = await capturingLogs(async () => {
      const started = await startChat(chatInput(), { db, transport, now: () => now });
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
    expect(await callRows(call.turnId)).toMatchObject([
      { outcome: "failed", errorCode: "upstream_502", generationId: "gen-midfail-1", costState: "pending", durationMs: 120, firstTokenMs: 120 },
    ]);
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

    expect(await call.done).toEqual({ turnId: call.turnId, outcome: "aborted", text: "Hola", finishReason: null, model: null });
    expect(await callRows(call.turnId)).toMatchObject([
      { outcome: "aborted", generationId: "gen-cancel-1", modelUsed: "openai/gpt-x", providerName: "OpenAI", costState: "pending", errorCode: null },
    ]);
    expect(await settleJobs(call.turnId)).toHaveLength(1);
  });

  it("stops when the caller's abort signal fires, keeping the first token time of the text received", async () => {
    let upstreamClosed!: () => void;
    const closed = new Promise<void>((resolve) => (upstreamClosed = resolve));
    let now = 1_000;
    answerChat = async (res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      now = 1_200;
      writeEvent(res, { id: "gen-signal-1", model: "openai/gpt-x", choices: [{ index: 0, delta: { content: "Hola" } }] });
      await new Promise((resolve) => res.on("close", resolve));
      upstreamClosed();
    };
    const controller = new AbortController();
    const call = await startChat(chatInput({ abortSignal: controller.signal }), { db, transport, now: () => now });

    const reader = call.textStream.getReader();
    expect(await reader.read()).toEqual({ done: false, value: "Hola" });
    now = 1_800;
    controller.abort();
    expect(await reader.read()).toEqual({ done: true, value: undefined });
    await closed;
    expect(await call.done).toMatchObject({ outcome: "aborted", text: "Hola", finishReason: null, model: null });
    expect(await callRows(call.turnId)).toMatchObject([{ outcome: "aborted", generationId: "gen-signal-1", durationMs: 800, firstTokenMs: 200 }]);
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
      expect(await call.done).toEqual({ turnId: call.turnId, outcome: "completed", text: "Hola mundo", finishReason: "stop", model: "openai/gpt-x" });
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

// ---------------------------------------------------------------- streamChat with tools

const toolPrompt = (tools: ToolSpec[], maxSteps?: number) => chatInput({ tools, ...(maxSteps === undefined ? {} : { maxSteps }) });
const requestBody = (index: number) => JSON.stringify(chatRequests.at(index)?.body);

const asksForLookup = (id: string, text?: string, finish?: string) =>
  answerWithTools({ id, ...(text === undefined ? {} : { text }), ...(finish === undefined ? {} : { finish }), calls: [{ id: "call_none", name: "lookup", args: { q: "x" } }] });

describe("streamChat with tools", () => {
  const lookupInput = z.object({ q: z.string() });
  const lookupSpec = (execute: ToolSpec<typeof lookupInput>["execute"]): ToolSpec<typeof lookupInput> => ({
    name: "lookup",
    description: "Look something up",
    inputSchema: lookupInput,
    execute,
  });

  it("runs the tool between two steps, appends its text in order and records a row per step", async () => {
    answerInOrder([
      answerWithTools({ id: "gen-tool-1", text: "Voy a buscar.", calls: [{ id: "call_1", name: "lookup", args: { q: "precio" } }], usage: { cost: 0.001 } }),
      answerWith({ id: "gen-tool-2", model: "openai/gpt-x", provider: "OpenAI", text: ["Es ", "10 €."], usage: { cost: 0.002 } }),
    ]);
    const execute = vi.fn<ToolSpec["execute"]>(async () => ({ output: { found: "10 EUR" }, appendText: "Fuente: tarifas" }));
    const call = await startChat({ ...toolPrompt([lookupSpec(execute)]), appearanceId: "app_tools" }, { db, transport });

    expect(await readAll(call.textStream)).toEqual(["Voy a buscar.", "\n\nFuente: tarifas", "\n\nEs ", "10 €."]);
    expect(await call.done).toEqual({ turnId: call.turnId, outcome: "completed", text: "Voy a buscar.\n\nFuente: tarifas\n\nEs 10 €.", finishReason: "stop", model: "openai/gpt-x" });

    expect(execute).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledWith({ q: "precio" }, { abortSignal: expect.any(AbortSignal), turnId: call.turnId, toolCallId: "call_1" });
    expect(await callRows(call.turnId)).toMatchObject([
      { step: 0, generationId: "gen-tool-1", costUsd: "0.001000000000", costState: "known", outcome: "completed", purpose: "chat", appearanceId: "app_tools" },
      { step: 1, generationId: "gen-tool-2", costUsd: "0.002000000000", costState: "known", outcome: "completed", purpose: "chat", appearanceId: "app_tools" },
    ]);
    // The first request offers the tool; the second carries its result.
    const [first, second] = chatRequests.slice(-2);
    expect(first?.body.tools).toMatchObject([{ type: "function", function: { name: "lookup", description: "Look something up" } }]);
    expect(JSON.stringify(second?.body.messages)).toContain("call_1");
    expect(JSON.stringify(second?.body.messages)).toContain("10 EUR");
  });

  it("excludes tool execution from each step's duration and keeps first token only for text steps", async () => {
    let now = 1_000;
    answerInOrder([
      (res) => {
        now = 1_200;
        answerWithTools({ id: "gen-timing-tool-1", calls: [{ id: "call_t", name: "lookup", args: { q: "x" } }], usage: { cost: 0.001 } })(res);
      },
      (res) => {
        now = 6_600;
        answerWith({ id: "gen-timing-tool-2", model: "openai/gpt-x", provider: "OpenAI", text: ["Listo"], usage: { cost: 0.002 } })(res);
      },
    ]);
    const execute = vi.fn<ToolSpec["execute"]>(async () => {
      // A slow webhook/MCP tool: its 5 s must not be attributed to the model.
      now += 5_000;
      return { output: {} };
    });
    const call = await startChat(toolPrompt([lookupSpec(execute)]), { db, transport, now: () => now });
    await call.done;

    const [first, second] = await callRows(call.turnId);
    expect(execute).toHaveBeenCalledOnce();
    expect(first).toMatchObject({ durationMs: 200, firstTokenMs: null });
    expect(second).toMatchObject({ durationMs: 400, firstTokenMs: 400 });
  });

  it("sends the session and the caching directive on every step of a call (MDL-D26)", async () => {
    answerInOrder([
      answerWithTools({ id: "gen-cache-s1", calls: [{ id: "call_c", name: "lookup", args: { q: "x" } }] }),
      answerWith({ id: "gen-cache-s2", model: "openai/gpt-x", text: ["ok"], usage: { cost: 0.002 } }),
    ]);
    const input = toolPrompt([lookupSpec(async () => ({ output: {} }))]);
    await (await startChat(input, { db, transport })).done;
    const steps = chatRequests.slice(-2);
    expect(steps).toHaveLength(2);
    for (const { body } of steps) expect(body).toMatchObject({ session_id: input.conversationId, cache_control: { type: "ephemeral" } });
  });

  it("offers a JSON Schema tool as it is and runs it with the model's arguments, unvalidated", async () => {
    answerInOrder([
      answerWithTools({ id: "gen-json-1", calls: [{ id: "call_j", name: "lookup", args: { reference: "X-1", extra: 7 } }] }),
      answerWith({ id: "gen-json-2", model: "openai/gpt-x", text: ["Listo"], usage: { cost: 0.002 } }),
    ]);
    const schema = { type: "object", properties: { reference: { type: "string", pattern: "^[A-Z]-\\d$" } }, required: ["reference"] };
    const execute = vi.fn<ToolSpec["execute"]>(async () => ({ output: { stock: 3 } }));
    const call = await startChat(toolPrompt([{ name: "lookup", description: "Look a reference up", inputSchema: { jsonSchema: schema }, execute }]), { db, transport });

    expect(await readAll(call.textStream)).toEqual(["Listo"]);
    const [first] = chatRequests.slice(-2);
    expect(first?.body.tools).toMatchObject([{ type: "function", function: { name: "lookup", parameters: schema } }]);
    // The undeclared `extra` argument is not stripped or refused here: the tool's own server validates.
    expect(execute).toHaveBeenCalledWith({ reference: "X-1", extra: 7 }, expect.objectContaining({ toolCallId: "call_j" }));
  });

  it("puts each tool's text after the step in call order, whichever finishes first, and drops text that does not fit", async () => {
    answerInOrder([
      answerWithTools({
        id: "gen-order-1",
        calls: [
          { id: "call_a", name: "lookup", args: { q: "a" } },
          { id: "call_b", name: "lookup", args: { q: "b" } },
          { id: "call_c", name: "lookup", args: { q: "c" } },
          { id: "call_d", name: "lookup", args: { q: "d" } },
        ],
      }),
      answerWith({ id: "gen-order-2", model: "openai/gpt-x", text: ["Listo"], usage: { cost: 0.002 } }),
    ]);
    const texts: Record<string, string> = { a: "A", b: "B", c: "x".repeat(4001), d: "" };
    const call = await startChat(
      toolPrompt([
        lookupSpec(async ({ q }) => {
          // The first call is the slowest, so completion order is the reverse of call order.
          await new Promise((resolve) => setTimeout(resolve, q === "a" ? 60 : 0));
          return { output: q, appendText: texts[q] };
        }),
      ]),
      { db, transport },
    );
    expect(await readAll(call.textStream)).toEqual(["A", "\n\nB", "\n\nListo"]);
    expect(await call.done).toMatchObject({ outcome: "completed", text: "A\n\nB\n\nListo" });
  });

  it.each([
    ["throws", async () => Promise.reject(new Error("SECRET-DB-PASSWORD host=10.0.0.5"))],
    ["returns no output", async () => ({ appendText: "never shown" }) as never],
    ["returns an output that is not JSON", async () => ({ output: { big: 10n }, appendText: "never shown" })],
  ])("tells the model only that the tool failed when it %s", async (label, run) => {
    // Generation ids are unique in mdl_calls, so each case needs its own.
    const id = label.replaceAll(" ", "-");
    answerInOrder([
      answerWithTools({ id: `gen-fail-${id}-1`, calls: [{ id: "call_f", name: "lookup", args: { q: "x" } }] }),
      answerWith({ id: `gen-fail-${id}-2`, model: "openai/gpt-x", text: ["Lo siento"], usage: { cost: 0.002 } }),
    ]);
    const { value: call, logged } = await capturingLogs(async () => {
      const started = await startChat(toolPrompt([lookupSpec(run)]), { db, transport });
      expect(await readAll(started.textStream)).toEqual(["Lo siento"]);
      expect(await started.done).toMatchObject({ outcome: "completed", text: "Lo siento" });
      return started;
    });

    const second = requestBody(-1);
    expect(second).toContain("call_f");
    expect(second).toContain("Tool execution failed");
    expect(second).not.toMatch(/SECRET|10\.0\.0\.5/);
    expect(logged).not.toMatch(/SECRET|10\.0\.0\.5/);
    expect(await callRows(call.turnId)).toHaveLength(2);
  });

  it("has no step cap unless the call sets one: the loop ends when the model answers in text", async () => {
    answerInOrder([
      ...Array.from({ length: 12 }, (_, i) => answerWithTools({ id: `gen-nocap-${i}`, calls: [{ id: `call_nocap_${i}`, name: "lookup", args: { q: "again" } }] })),
      answerWith({ id: "gen-nocap-final", model: "openai/gpt-x", provider: "OpenAI", text: ["Listo."], usage: { cost: 0.001 } }),
    ]);
    const execute = vi.fn<ToolSpec["execute"]>(async () => ({ output: "ok" }));
    const before = chatRequests.length;
    const call = await startChat(toolPrompt([lookupSpec(execute)]), { db, transport });
    expect(await call.done).toMatchObject({ outcome: "completed", text: "Listo." });
    expect(chatRequests.slice(before).map(({ body }) => body.tool_choice)).toEqual(Array(13).fill("auto"));
    expect(execute).toHaveBeenCalledTimes(12);
    expect(await callRows(call.turnId)).toHaveLength(13);
  });

  it("stops after maxSteps requests, the last one without tool calls so the model has to answer in text", async () => {
    keepsAskingForTools("gen-loop-1", { q: "again" });
    const execute = vi.fn<ToolSpec["execute"]>(async () => ({ output: "ok" }));
    const before = chatRequests.length;
    const call = await startChat(toolPrompt([lookupSpec(execute)], 3), { db, transport });
    expect(await call.done).toMatchObject({ outcome: "completed", text: "Sin más datos." });
    const bodies = chatRequests.slice(before).map(({ body }) => body.tool_choice);
    expect(bodies).toEqual(["auto", "auto", "none"]);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("makes the step after the one that reaches the bot's spend cap answer without tools (a bot without one keeps the loop: see the test with no step cap)", async () => {
    keepsAskingForTools("gen-spend-loop", { q: "again" });
    const input = toolPrompt([lookupSpec(async () => ({ output: "ok" }))]);
    // Every tool step costs 0.001: the third one reaches a monthly cap of 0.0025.
    await db.insert(mdlBotCaps).values({ botId: input.botId, clientId: input.clientId, monthlyUsd: "0.0025", updatedBy: "admin_test" });
    const capped = chatRequests.length;
    const call = await startChat(input, { db, transport });
    expect(await call.done).toMatchObject({ outcome: "completed", text: "Sin más datos." });
    expect(chatRequests.slice(capped).map(({ body }) => body.tool_choice)).toEqual(["auto", "auto", "auto", "none"]);
  });

  describe("when the model asks for a tool in a step that must answer in text", () => {
    it.each(["step limit", "spend cap"])("keeps the answer written in that step and records the refused call: %s", async (limit) => {
      const input = toolPrompt([lookupSpec(async () => ({ output: "ok" }))], limit === "step limit" ? 2 : undefined);
      if (limit === "spend cap") await db.insert(mdlBotCaps).values({ botId: input.botId, clientId: input.clientId, monthlyUsd: "0.0005", updatedBy: "admin_test" });
      answerInOrder([asksForLookup(`gen-none-1-${limit}`), asksForLookup(`gen-none-2-${limit}`, "Cuesta 10 €.")]);
      const { value: result } = await capturingLogs(async () => {
        const call = await startChat(input, { db, transport });
        expect(await readAll(call.textStream)).toEqual(["Cuesta 10 €."]);
        return call.done;
      });
      expect(chatRequests.at(-1)?.body.tool_choice).toBe("none");
      expect(result).toMatchObject({ outcome: "completed", text: "Cuesta 10 €.", finishReason: "tool-calls" });
      expect(await callRows(result.turnId)).toMatchObject([{ outcome: "completed" }, { outcome: "completed", errorCode: null, costState: "known" }]);
      expect((await events(input.clientId)).map(({ code, data }) => [code, data])).toEqual([["models.tool_call_rejected", { botId: input.botId, step: 1 }]]);
    });

    it.each([
      ["function_call", "tool-calls"],
      ["stop", "stop"],
      ["length", "length"],
      ["content_filter", "content-filter"],
      ["error", "error"],
    ])("ends that step with the provider's own reason, so a cut stays a cut: %s", async (finish, finishReason) => {
      answerInOrder([asksForLookup(`gen-none-5-${finish}`), asksForLookup(`gen-none-6-${finish}`, "Cuesta 10 €.", finish)]);
      const input = toolPrompt([lookupSpec(async () => ({ output: "ok" }))], 2);
      const { value: result } = await capturingLogs(async () => (await startChat(input, { db, transport })).done);
      expect(result).toMatchObject({ outcome: "completed", text: "Cuesta 10 €.", finishReason });
    });

    it("still fails when that step wrote nothing, whatever an earlier one said", async () => {
      const input = toolPrompt([lookupSpec(async () => ({ output: "ok" }))], 2);
      answerInOrder([asksForLookup("gen-none-3", "Voy a mirar."), asksForLookup("gen-none-4", "\n")]);
      const { value: result } = await capturingLogs(async () => (await startChat(input, { db, transport })).done);
      expect(result).toMatchObject({ outcome: "failed" });
      expect((await events(input.clientId)).map(({ code }) => code)).toEqual(["models.call_failed"]);
    });
  });

  it("starts the text of a step after a tool step on its own paragraph even when no tool added text", async () => {
    answerInOrder([
      answerWithTools({ id: "gen-sep-1", text: "Voy a buscar.", calls: [{ id: "call_sep", name: "lookup", args: { q: "x" } }] }),
      answerWith({ id: "gen-sep-2", model: "openai/gpt-x", provider: "OpenAI", text: ["Es ", "10 €."], usage: { cost: 0.002 } }),
    ]);
    const call = await startChat(toolPrompt([lookupSpec(async () => ({ output: "ok" }))]), { db, transport });
    expect(await readAll(call.textStream)).toEqual(["Voy a buscar.", "\n\nEs ", "10 €."]);
    expect(await call.done).toMatchObject({ outcome: "completed", text: "Voy a buscar.\n\nEs 10 €." });
  });

  it("does not start with a blank line when the tool step said nothing", async () => {
    answerInOrder([
      answerWithTools({ id: "gen-nosep-1", calls: [{ id: "call_nosep", name: "lookup", args: { q: "x" } }] }),
      answerWith({ id: "gen-nosep-2", model: "openai/gpt-x", provider: "OpenAI", text: ["Es 10 €."] }),
    ]);
    const call = await startChat(toolPrompt([lookupSpec(async () => ({ output: "ok" }))]), { db, transport });
    expect(await readAll(call.textStream)).toEqual(["Es 10 €."]);
  });

  describe("when the row of a later step cannot be written", () => {
    beforeAll(async () => {
      await db.execute(sql`create function mdl_test_block_step() returns trigger language plpgsql as $$
        begin raise exception 'step blocked'; end $$`);
      await db.execute(sql`create trigger mdl_test_block_step before insert on mdl_calls for each row
        when (new.step = 1 and new.bot_id like 'bot_blockstep%') execute function mdl_test_block_step()`);
    });
    afterAll(async () => {
      await db.execute(sql`drop trigger mdl_test_block_step on mdl_calls`);
      await db.execute(sql`drop function mdl_test_block_step()`);
    });

    it("does not make the request of that step and ends the call as failed", async () => {
      answerInOrder([
        answerWithTools({ id: "gen-blockstep-1", text: "Voy.", calls: [{ id: "call_bs", name: "lookup", args: { q: "x" } }] }),
        answerWith({ id: "gen-blockstep-2", model: "openai/gpt-x", provider: "OpenAI", text: ["Nunca."] }),
      ]);
      const before = chatRequests.length;
      const input = toolPrompt([lookupSpec(async () => ({ output: "ok" }))]);
      input.botId = "bot_blockstep_1";
      const call = await startChat(input, { db, transport });
      expect(await readAll(call.textStream).catch(() => "failed")).toBe("failed");
      expect(await call.done).toMatchObject({ outcome: "failed", text: "Voy." });
      expect(chatRequests.length - before).toBe(1);
      expect(await callRows(call.turnId)).toMatchObject([{ step: 0, outcome: "completed" }]);
    });
  });

  it("answers a call to an unknown tool or with a bad input itself and records only a rejection event", async () => {
    answerInOrder([
      answerWithTools({
        id: "gen-rej-1",
        calls: [
          { id: "call_ghost", name: "ghost", args: {} },
          { id: "call_bad", name: "lookup", args: { q: 42 } },
          { id: "call_odd", name: "Not A Tool!", args: {} },
        ],
      }),
      answerWith({ id: "gen-rej-2", model: "openai/gpt-x", text: ["Ok"], usage: { cost: 0.002 } }),
    ]);
    const execute = vi.fn<ToolSpec["execute"]>(async () => ({ output: "never" }));
    const input = toolPrompt([lookupSpec(execute)]);
    const call = await startChat(input, { db, transport });
    expect(await call.done).toMatchObject({ outcome: "completed", text: "Ok" });

    expect(execute).not.toHaveBeenCalled();
    const all = await events(input.clientId);
    expect(all.map((event) => event.code)).toEqual(["models.tool_call_rejected", "models.tool_call_rejected", "models.tool_call_rejected"]);
    expect(all.map(({ level, subjectType, subjectId, data }) => ({ level, subjectType, subjectId, data }))).toEqual(
      expect.arrayContaining([
        { level: "warn", subjectType: "model_call", subjectId: call.turnId, data: { botId: input.botId, step: 0, toolName: "ghost" } },
        { level: "warn", subjectType: "model_call", subjectId: call.turnId, data: { botId: input.botId, step: 0, toolName: "lookup" } },
        { level: "warn", subjectType: "model_call", subjectId: call.turnId, data: { botId: input.botId, step: 0 } },
      ]),
    );
  });

  describe("when the arguments of a call are not valid JSON", () => {
    // Nothing is required, so an empty object would be a valid call.
    const noteSchema = { type: "object", properties: { subject: { type: "string" }, message: { type: "string" } } };
    const noteSpec = (execute: ToolSpec["execute"]): ToolSpec => ({ name: "note", description: "Send a note", inputSchema: { jsonSchema: noteSchema }, execute });
    type Delta = { index: number; id?: string; name?: string; args?: string };

    /** A step made of raw tool call deltas, one list per chunk; without `finish` the stream ends giving no reason. */
    const answerWithDeltas = (id: string, chunks: Delta[][], finish?: string) => (res: ServerResponse) => {
      const head = { id, model: "openai/gpt-x", provider: "OpenAI" };
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const deltas of chunks) {
        const tool_calls = deltas.map(({ index, id: callId, name, args }) => ({ index, ...(callId && { id: callId }), ...(name && { type: "function" }), function: { ...(name && { name }), arguments: args ?? "" } }));
        writeEvent(res, { ...head, choices: [{ index: 0, delta: { role: "assistant", content: "", tool_calls } }] });
      }
      if (finish) writeEvent(res, { ...head, choices: [{ index: 0, delta: { content: "" }, finish_reason: finish }] });
      writeEvent(res, { ...head, choices: [], usage: { prompt_tokens: 10, completion_tokens: 25, total_tokens: 35, cost: 0.001 } });
      res.end("data: [DONE]\n\n");
    };

    async function runNote(id: string, chunks: Delta[][], finish?: string) {
      answerInOrder([answerWithDeltas(`gen-${id}-1`, chunks, finish), answerWith({ id: `gen-${id}-2`, model: "openai/gpt-x", provider: "OpenAI", text: ["Listo"], usage: { cost: 0.001 } })]);
      const execute = vi.fn<ToolSpec["execute"]>(async () => ({ output: "ok" }));
      const input = toolPrompt([noteSpec(execute)]);
      const before = chatRequests.length;
      const call = await startChat(input, { db, transport });
      const result = await call.done;
      return { result, inputs: execute.mock.calls.map(([args]) => args), requests: chatRequests.length - before, codes: (await events(input.clientId)).map((event) => event.code) };
    }

    it.each([
      ["single quotes in one chunk", "quotes", [[{ index: 0, id: "call_m", name: "note", args: "{'subject':'Budget'}" }]]],
      ["a trailing comma over several chunks", "comma", [[{ index: 0, id: "call_m", name: "note" }], [{ index: 0, args: '{"subject":' }], [{ index: 0, args: '"Budget",}' }]]],
    ] satisfies [string, string, Delta[][]][])("refuses the call and lets the model try again: %s", async (_label, id, chunks) => {
      const { result, inputs, requests, codes } = await runNote(`malformed-${id}`, chunks, "tool_calls");
      expect(inputs).toEqual([]);
      expect(codes).toEqual(["models.tool_call_rejected"]);
      expect(requests).toBe(2);
      expect(requestBody(-1)).toContain("JSON parsing failed");
      expect(result).toMatchObject({ outcome: "completed", text: "Listo", finishReason: "stop" });
    });

    it.each([
      ["no finish reason", "none", undefined],
      ["the reason `error`", "error", "error"],
    ])("runs nothing and ends as cut when the stream stops in the middle of the arguments with %s", async (_label, id, finish) => {
      const chunks = [[{ index: 0, id: "call_m", name: "note", args: '{"subject":"Budget",' }], [{ index: 0, args: '"message":"I need 300 un' }]];
      const { result, inputs, requests } = await runNote(`cut-${id}`, chunks, finish);
      expect(inputs).toEqual([]);
      expect(requests).toBe(1);
      expect(result).toMatchObject({ outcome: "completed", finishReason: "error" });
    });

    it("runs nothing of a step the provider cut, not even a call whose arguments had arrived whole", async () => {
      const chunks = [[{ index: 0, id: "call_a", name: "note", args: '{"subject":"A"}' }], [{ index: 1, id: "call_b", name: "note", args: '{"subject":"B' }]];
      const { result, inputs, requests } = await runNote("cut-mixed", chunks);
      expect(inputs).toEqual([]);
      expect(requests).toBe(1);
      expect(result).toMatchObject({ outcome: "completed", finishReason: "error" });
    });

    it.each([
      ["with their own ids", "ids", (n: number) => `call_${n}`],
      ["without ids", "noids", () => undefined],
      ["with a repeated id", "sameid", () => "call_same"],
    ])("refuses only the malformed ones of several calls in one step, %s", async (_label, id, callId) => {
      const start = (index: number, args?: string) => ({ index, id: callId(index), name: "note", args });
      const chunks = [
        // The first is malformed and is only settled at the end, after the whole ones; the third and fourth have no arguments to give.
        [start(0, '{"subject":')],
        [start(1, '{"subject":"B"}'), start(2, "{}")],
        [start(3)],
        [start(4, '{"subject":')],
        [{ index: 0, args: "'A'}" }, { index: 4, args: '"E"}' }],
        [start(5, "{'subject':'F'}")],
      ] as Delta[][];
      const { result, inputs, codes } = await runNote(`several-${id}`, chunks, "tool_calls");
      expect(inputs).toHaveLength(4);
      expect(inputs).toEqual(expect.arrayContaining([{ subject: "B" }, { subject: "E" }, {}]));
      expect(inputs.filter((args) => JSON.stringify(args) === "{}")).toHaveLength(2);
      expect(codes).toEqual(["models.tool_call_rejected", "models.tool_call_rejected"]);
      expect(result).toMatchObject({ outcome: "completed", text: "Listo" });
    });
  });

  it.each([
    ["alone", "bare", { type: "object" }],
    ["closed", "closed", { type: "object", additionalProperties: false }],
  ])("sends `properties` for a JSON Schema tool without parameters, and nothing else of its own: %s", async (_label, id, jsonSchema) => {
    answerChat = answerWith({ id: `gen-noprops-${id}`, model: "openai/gpt-x", text: ["Hola"], usage: { cost: 0.001 } });
    const call = await startChat(toolPrompt([{ name: "ping", description: "Ping", inputSchema: { jsonSchema }, execute: async () => ({ output: "ok" }) }]), { db, transport });
    await call.done;
    // Exact, so that an `additionalProperties` the server did not write would show.
    expect(chatRequests.at(-1)?.body.tools).toEqual([{ type: "function", function: { name: "ping", description: "Ping", parameters: { ...jsonSchema, properties: {} } } }]);
  });

  it("sends no tools when the input has none", async () => {
    answerChat = answerWith({ id: "gen-notools-1", model: "openai/gpt-x", text: ["Hola"], usage: { cost: 0.001 } });
    const call = await startChat(chatInput(), { db, transport });
    expect(await call.done).toMatchObject({ outcome: "completed", text: "Hola" });
    expect(chatRequests.at(-1)?.body).not.toHaveProperty("tools");
  });
});

// ---------------------------------------------------------------- embed

const vectors = (count: number, dimensions: number) => Array.from({ length: count }, (_item, row) => Array.from({ length: dimensions }, (_value, column) => (row + column) / 100));

function answerEmbeddings(options: { count: number; dimensions: number; usage?: Record<string, number> | null; provider?: string; model?: string }) {
  answerEmbed = (res) => {
    res.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        id: "embd-abc123",
        object: "list",
        data: vectors(options.count, options.dimensions).map((embedding, index) => ({ object: "embedding", embedding, index })),
        model: options.model ?? "qwen/qwen3-embedding-8b",
        ...(options.provider ? { provider: options.provider } : {}),
        ...(options.usage === null ? {} : { usage: { prompt_tokens: 12, total_tokens: 12, ...options.usage } }),
      }),
    );
  };
}

const answerListed = (data: unknown[]) => {
  answerEmbed = (res) => {
    res.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({ id: "embd-abc123", object: "list", data, model: "qwen/qwen3-embedding-8b", usage: { prompt_tokens: 12, total_tokens: 12, cost: 0.000002 } }),
    );
  };
};
const item = (index: number | undefined, vector: number[]) => ({ object: "embedding", embedding: vector, ...(index === undefined ? {} : { index }) });

describe("embed", () => {
  let embeds = 0;
  function embedInput(overrides: Partial<EmbedInput> = {}): EmbedInput {
    embeds += 1;
    return {
      clientId: `cli_emb_${embeds}`,
      botId: `bot_emb_${embeds}`,
      conversationId: `cnv_emb_${embeds}`,
      model: "qwen/qwen3-embedding-8b",
      dimensions: 4,
      values: ["uno", "dos"],
      ...overrides,
    };
  }

  it("returns the vectors and records one embedding row with the cost the response reported", async () => {
    answerEmbeddings({ count: 2, dimensions: 4, provider: "DeepInfra", usage: { cost: 0.0000024 } });
    const input = embedInput();
    const result = await startEmbed(input, { db, transport });

    expect(result.embeddings).toEqual(vectors(2, 4));
    const [row, ...others] = await callRows(result.turnId);
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      step: 0,
      clientId: input.clientId,
      botId: input.botId,
      conversationId: input.conversationId,
      purpose: "embedding",
      keyMode: "instance",
      modelRequested: "qwen/qwen3-embedding-8b",
      modelUsed: "qwen/qwen3-embedding-8b",
      providerName: "DeepInfra",
      generationId: null,
      inputTokens: 12,
      outputTokens: 0,
      costUsd: "0.000002400000",
      outcome: "completed",
      costState: "known",
      errorCode: null,
    });
    expect(row?.settledAt).toBeInstanceOf(Date);
    expect(await settleJobs(result.turnId)).toEqual([]);
    expect(await events(input.clientId)).toEqual([]);
  });

  it("sends the key, the values, the dimensions and data_collection deny, and zdr only when asked", async () => {
    answerEmbeddings({ count: 1, dimensions: 4, usage: { cost: 0.000001 } });
    await startEmbed(embedInput({ values: ["uno"] }), { db, transport });
    await startEmbed(embedInput({ values: ["uno"], privacy: { zdr: true } }), { db, transport });
    await startEmbed(embedInput({ values: ["uno"], privacy: { dataCollection: "allow" } }), { db, transport });

    const [plain, zdr, allow] = embedRequests.slice(-3);
    expect(plain?.authorization).toBe("Bearer test-key");
    expect(plain?.body).toEqual({ model: "qwen/qwen3-embedding-8b", input: ["uno"], dimensions: 4, provider: { data_collection: "deny" } });
    expect(zdr?.body.provider).toEqual({ data_collection: "deny", zdr: true });
    expect(allow?.body.provider).toEqual({ data_collection: "allow" });
  });

  it("pins the bot's embedding provider, preferred or alone, next to the data policy; without one nothing is added", async () => {
    answerEmbeddings({ count: 1, dimensions: 4, usage: { cost: 0.000001 } });
    await startEmbed(embedInput({ values: ["uno"], provider: { slug: "nebius", only: false } }), { db, transport });
    await startEmbed(embedInput({ values: ["uno"], provider: { slug: "deepinfra", only: true }, privacy: { zdr: true } }), { db, transport });

    const [prefer, only] = embedRequests.slice(-2);
    expect(prefer?.body).toEqual({ model: "qwen/qwen3-embedding-8b", input: ["uno"], dimensions: 4, provider: { data_collection: "deny", order: ["nebius"] } });
    expect(only?.body.provider).toEqual({ data_collection: "deny", zdr: true, only: ["deepinfra"] });
  });

  it("returns the tokens and the cost the response reported, for an admin's estimate", async () => {
    answerEmbeddings({ count: 1, dimensions: 4, usage: { cost: 0.0000024 } });
    const result = await startEmbed(embedInput({ values: ["uno"] }), { db, transport });
    expect(result.usage).toEqual({ tokens: 12, costUsd: "0.0000024" });
  });

  it("records the duration of the request and no first token, including on failure", async () => {
    answerEmbeddings({ count: 1, dimensions: 4, usage: { cost: 0.000001 } });
    const ok = await startEmbed(embedInput({ values: ["uno"] }), { db, transport, now: tickingClock(25) });
    expect(await callRows(ok.turnId)).toMatchObject([{ durationMs: 25, firstTokenMs: null }]);

    answerEmbed = (res) => {
      res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: 503 } }));
    };
    const failed = embedInput({ values: ["uno"] });
    await expect(startEmbed(failed, { db, transport, now: tickingClock(25) })).rejects.toBeInstanceOf(ModelCallError);
    const [row] = await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, failed.clientId));
    expect(row).toMatchObject({ outcome: "failed", durationMs: 25, firstTokenMs: null });
  });

  it("marks the cost unavailable with a warning when the response has none", async () => {
    answerEmbeddings({ count: 2, dimensions: 4 });
    const input = embedInput();
    const result = await startEmbed(input, { db, transport });
    expect(result.embeddings).toHaveLength(2);

    expect(await callRows(result.turnId)).toMatchObject([
      { outcome: "completed", costUsd: null, costState: "unavailable", providerName: null, inputTokens: 12, generationId: null },
    ]);
    expect(await events(input.clientId)).toEqual([
      { level: "warn", code: "models.cost_unavailable", subjectType: "model_call", subjectId: result.turnId, data: { botId: input.botId, step: 0 } },
    ]);
    expect(await settleJobs(result.turnId)).toEqual([]);
  });

  it("fails with dimensions_mismatch, keeping the cost already paid, when a vector has the wrong length", async () => {
    answerEmbeddings({ count: 2, dimensions: 3, provider: "DeepInfra", usage: { cost: 0.000003 } });
    const input = embedInput();
    const failure = await startEmbed(input, { db, transport }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ModelCallError);
    expect(failure).toMatchObject({ code: "dimensions_mismatch" });
    const [row] = await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, input.clientId));
    expect(row).toMatchObject({
      outcome: "failed",
      errorCode: "dimensions_mismatch",
      costUsd: "0.000003000000",
      costState: "known",
      inputTokens: 12,
      purpose: "embedding",
    });
    expect(await events(input.clientId)).toEqual([
      { level: "error", code: "models.call_failed", subjectType: "model_call", subjectId: row?.turnId, data: { botId: input.botId, step: 0, errorCode: "dimensions_mismatch" } },
    ]);
  });

  it("fails, with the SDK's safe code, when fewer vectors come back than values", async () => {
    answerEmbeddings({ count: 1, dimensions: 4, usage: { cost: 0.000001 } });
    const input = embedInput();
    await expect(startEmbed(input, { db, transport })).rejects.toBeInstanceOf(ModelCallError);
    expect(await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, input.clientId))).toMatchObject([{ outcome: "failed", errorCode: "AI_InvalidResponseDataError" }]);
  });

  it("returns the vectors in the order of the values when the response lists them in another order", async () => {
    answerListed([item(2, [2, 2]), item(0, [0, 0]), item(1, [1, 1])]);
    const result = await startEmbed(embedInput({ dimensions: 2, values: ["a", "b", "c"] }), { db, transport });
    expect(result.embeddings).toEqual([[0, 0], [1, 1], [2, 2]]);
  });

  it.each([
    ["has no index", [item(undefined, [0, 0]), item(undefined, [1, 1])]],
    ["repeats an index", [item(0, [0, 0]), item(0, [1, 1])]],
    ["has an index out of range", [item(0, [0, 0]), item(5, [1, 1])]],
  ])("fails with order_mismatch, keeping the cost, when the response %s", async (_label, data) => {
    answerListed(data);
    const input = embedInput({ dimensions: 2, values: ["a", "b"] });
    const failure = await startEmbed(input, { db, transport }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "order_mismatch" });
    expect(await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, input.clientId))).toMatchObject([
      { outcome: "failed", errorCode: "order_mismatch", costState: "known", inputTokens: 12 },
    ]);
  });

  it("gives up after its time limit and records the call as failed with timeout", async () => {
    answerEmbed = () => {};
    const input = embedInput();
    const failure = await startEmbed(input, { db, transport, timeoutMs: 200 }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "timeout" });
    expect(await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, input.clientId))).toMatchObject([{ outcome: "failed", errorCode: "timeout" }]);
  });

  it("rejects more than 128 values, empty ones and bad dimensions without writing or calling", async () => {
    const requests = embedRequests.length;
    for (const bad of [
      embedInput({ values: Array.from({ length: 129 }, () => "x") }),
      embedInput({ values: [] }),
      embedInput({ values: ["ok", ""] }),
      embedInput({ values: ["x".repeat(100_001)] }),
      embedInput({ dimensions: 0 }),
      embedInput({ dimensions: 4001 }),
      embedInput({ model: "not a model" }),
    ]) {
      await expect(startEmbed(bad, { db, transport })).rejects.toBeInstanceOf(InvalidRecordError);
      expect(await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, bad.clientId))).toEqual([]);
    }
    expect(embedRequests).toHaveLength(requests);

    answerEmbeddings({ count: 128, dimensions: 4, usage: { cost: 0.0001 } });
    const ok = embedInput({ values: Array.from({ length: 128 }, () => "x") });
    expect((await startEmbed(ok, { db, transport })).embeddings).toHaveLength(128);
  });

  it("refuses without an API key before writing or calling anything", async () => {
    const input = embedInput();
    const requests = embedRequests.length;
    await expect(startEmbed(input, { db, transport: { ...transport, apiKey: undefined } })).rejects.toBeInstanceOf(MissingApiKeyError);
    expect(embedRequests).toHaveLength(requests);
    expect(await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, input.clientId))).toEqual([]);
  });

  it.each([
    [400, "http_400"],
    [404, "http_404"],
    [503, "http_503"],
  ])("records a failed row, an event and a safe error on HTTP %i", async (status, code) => {
    answerEmbed = (res) => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: status, message: "No provider for: call Ana" } }));
    };
    const input = embedInput({ values: ["Soy Ana, llámame al 600 000 000"] });
    const { value: failure, logged } = await capturingLogs(() => startEmbed(input, { db, transport }).catch((error: unknown) => error));

    expect(failure).toBeInstanceOf(ModelCallError);
    expect(failure).toMatchObject({ code, message: `Model call failed: ${code}` });
    expect(logged).not.toMatch(/Ana|600 000/);
    const [row] = await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, input.clientId));
    expect(row).toMatchObject({ outcome: "failed", errorCode: code, costState: "unavailable", costUsd: null, generationId: null });
    expect(await events(input.clientId)).toEqual([
      { level: "error", code: "models.call_failed", subjectType: "model_call", subjectId: row?.turnId, data: { botId: input.botId, step: 0, errorCode: code } },
    ]);
  });

  it("records an abort without a failure event", async () => {
    const controller = new AbortController();
    controller.abort();
    const input = embedInput({ abortSignal: controller.signal });
    await expect(startEmbed(input, { db, transport })).rejects.toMatchObject({ code: "aborted" });
    expect(await db.select().from(mdlCalls).where(eq(mdlCalls.clientId, input.clientId))).toMatchObject([{ outcome: "aborted", errorCode: null }]);
    expect(await events(input.clientId)).toEqual([]);
  });

  it("calls nothing when the first record cannot be written", async () => {
    const broken = createDb(url.replace(/\/[^/]+$/, "/bubblechat_missing_database"), { max: 1 });
    const requests = embedRequests.length;
    try {
      const error = await startEmbed(embedInput(), { db: broken, transport }).catch((caught: unknown) => caught);
      expect(safeErrorCode(error)).toBe("3D000");
      expect(embedRequests).toHaveLength(requests);
    } finally {
      await broken.$client.end({ timeout: 5 });
    }
  });

  describe("when the closing write fails", () => {
    beforeAll(async () => {
      await db.execute(sql`create function mdl_test_block_embed_update() returns trigger language plpgsql as $$
        begin raise exception 'settlement blocked'; end $$`);
      await db.execute(sql`create trigger mdl_test_block_embed_update before update on mdl_calls for each row
        when (old.bot_id like 'bot_embblocked%') execute function mdl_test_block_embed_update()`);
    });
    afterAll(async () => {
      await db.execute(sql`drop trigger mdl_test_block_embed_update on mdl_calls`);
      await db.execute(sql`drop function mdl_test_block_embed_update()`);
    });

    it("still returns the vectors and records an event; that cost stays lost", async () => {
      answerEmbeddings({ count: 2, dimensions: 4, usage: { cost: 0.000002 } });
      const input = embedInput({ botId: "bot_embblocked_1" });
      const result = await startEmbed(input, { db, transport });

      expect(result.embeddings).toEqual(vectors(2, 4));
      expect(await callRows(result.turnId)).toMatchObject([{ outcome: "started", costState: "pending", costUsd: null }]);
      expect(await events(input.clientId)).toEqual([
        { level: "error", code: "models.record_failed", subjectType: "model_call", subjectId: result.turnId, data: { botId: "bot_embblocked_1", errorCode: "P0001" } },
      ]);
    });
  });
});
// ---------------------------------------------------------------- resolveCall

/** A completed call whose cost is still pending. */
async function pendingCall(generationId: string, provider: string | null = "OpenAI") {
  answerChat = answerWith({ id: generationId, model: "openai/gpt-x", provider: provider ?? undefined, text: ["Hola"] });
  const input = chatInput({ appearanceId: "app_resolve" });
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

  it("creates a later step's row from step 0's attribution, without timings", async () => {
    const { input, payload } = await pendingCall("gen-step0-1");
    generations.set("gen-step1-1", { status: 200, body: { data: { model: "openai/gpt-x", provider_name: "OpenAI", total_cost: 0.00042, tokens_prompt: 5, tokens_completion: 7 } } });
    await resolveCallWith({ turnId: payload.turnId, step: 1, generationId: "gen-step1-1" }, { db, transport });

    expect((await callRows(payload.turnId))[1]).toMatchObject({
      step: 1,
      durationMs: null,
      firstTokenMs: null,
      clientId: input.clientId,
      botId: input.botId,
      conversationId: input.conversationId,
      appearanceId: "app_resolve",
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

  it("keeps the timings measured at settlement when the job fills the cost", async () => {
    answerChat = answerWith({ id: "gen-timing-resolve-1", model: "openai/gpt-x", provider: "OpenAI", text: ["Hola"] });
    const call = await startChat(chatInput(), { db, transport, now: tickingClock() });
    await call.done;
    const [before] = await callRows(call.turnId);
    expect(before?.durationMs).toBeGreaterThan(0);
    expect(before?.firstTokenMs).toBeGreaterThan(0);

    generations.set("gen-timing-resolve-1", {
      status: 200,
      body: { data: { model: "openai/gpt-x", provider_name: "OpenAI", total_cost: 0.0005, tokens_prompt: 10, tokens_completion: 25 } },
    });
    await resolveCallWith({ turnId: call.turnId, step: 0, generationId: "gen-timing-resolve-1" }, { db, transport });
    expect(await callRows(call.turnId)).toMatchObject([
      { durationMs: before?.durationMs, firstTokenMs: before?.firstTokenMs, costState: "known", costUsd: "0.000500000000" },
    ]);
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
describe("call timings", () => {
  const base = {
    step: 0,
    clientId: "cli_timing_upsert",
    botId: "bot_timing_upsert",
    purpose: "chat" as const,
    keyMode: "instance" as const,
    modelRequested: "openai/gpt-x",
    outcome: "started" as const,
    costState: "pending" as const,
  };

  const row = (overrides: Partial<typeof mdlCalls.$inferInsert>) => ({ ...base, turnId: crypto.randomUUID(), ...overrides });

  it("keeps timings already written and fills them only when they were missing", async () => {
    const kept = { ...base, turnId: crypto.randomUUID(), durationMs: 20, firstTokenMs: 5 };
    await upsertCalls(db, [kept]);
    await upsertCalls(db, [{ ...kept, outcome: "completed", costState: "known", costUsd: "0.001", durationMs: 999, firstTokenMs: 999 }]);
    expect(await callRows(kept.turnId)).toMatchObject([{ durationMs: 20, firstTokenMs: 5, outcome: "completed" }]);

    const filled = { ...base, turnId: crypto.randomUUID() };
    await db.insert(mdlCalls).values(filled);
    await upsertCalls(db, [{ ...filled, outcome: "completed", costState: "known", costUsd: "0.001", durationMs: 30, firstTokenMs: 10 }]);
    expect(await callRows(filled.turnId)).toMatchObject([{ durationMs: 30, firstTokenMs: 10 }]);
  });

  it("rejects negative durations and a first token without a duration or beyond it", async () => {
    await expect(db.insert(mdlCalls).values(row({ durationMs: -1 }))).rejects.toThrow(/Failed query/);
    await expect(db.insert(mdlCalls).values(row({ durationMs: 10, firstTokenMs: 11 }))).rejects.toThrow(/Failed query/);
    await expect(db.insert(mdlCalls).values(row({ durationMs: null, firstTokenMs: 0 }))).rejects.toThrow(/Failed query/);
    const [ok] = await db.insert(mdlCalls).values(row({ durationMs: 10, firstTokenMs: 10, outcome: "completed", costState: "unavailable" })).returning();
    expect(ok).toMatchObject({ durationMs: 10, firstTokenMs: 10 });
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

  it("lists an embedding or rerank model once, as requested, however each provider names it", async () => {
    const embedding = { purpose: "embedding" as const, modelRequested: "qwen/qwen3-embedding-8b" };
    const rerank = { purpose: "rerank" as const, modelRequested: "cohere/rerank-4-fast" };
    await seed("cnv_usage_case", [
      { costUsd: "0.1", modelUsed: "Qwen/Qwen3-Embedding-8B", ...embedding },
      { costUsd: "0.1", modelUsed: "qwen3-embedding-8b", ...embedding },
      { costUsd: "0.1", modelUsed: "rerank-v4.0-fast", ...rerank },
      { costUsd: "0.1", modelUsed: "Cohere-rerank-v4.0-fast", ...rerank },
      // A chat step names the model that answered, which a fallback may have been.
      { costUsd: "0.1", modelUsed: "OpenAI/GPT-Y" },
    ]);
    expect((await usageByConversation(admin, ["cnv_usage_case"])).get("cnv_usage_case")?.models).toEqual([
      "cohere/rerank-4-fast",
      "openai/gpt-y",
      "qwen/qwen3-embedding-8b",
    ]);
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

  it("refuses a client scope with ForbiddenError", async () => {
    await seed("cnv_usage_secret", [{ costUsd: "3" }]);
    await expect(usageByConversation(client, ["cnv_usage_secret"])).rejects.toMatchObject({ code: "forbidden" });
  });

  it("accepts 100 ids and rejects more", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `cnv_usage_many_${i}`);
    expect((await usageByConversation(admin, ids.slice(0, 100))).size).toBe(0);
    await expect(usageByConversation(admin, ids)).rejects.toBeInstanceOf(InvalidInputError);
  });
});

describe("callsOfConversation", () => {
  const admin = { kind: "admin", userId: "11111111-1111-4111-8111-111111111111" } as const;
  const client = { kind: "client", userId: "22222222-2222-4222-8222-222222222222", clientId: "33333333-3333-4333-8333-333333333333" } as const;
  const base = {
    clientId: "cli_calls",
    botId: "bot_calls",
    purpose: "chat" as const,
    keyMode: "instance" as const,
    modelRequested: "openai/gpt-x",
    outcome: "completed" as const,
    costState: "known" as const,
  };

  it("lists each request with the provider that answered and its own cost, oldest first", async () => {
    await db.insert(mdlCalls).values([
      { ...base, turnId: crypto.randomUUID(), step: 1, at: new Date("2026-12-08T09:00:02Z"), conversationId: "cnv_calls_a", modelUsed: "Vendor/Model-B", providerName: "River", costUsd: "0.0021", inputTokens: 40, outputTokens: 9 },
      { ...base, turnId: crypto.randomUUID(), step: 0, at: new Date("2026-12-08T09:00:01Z"), conversationId: "cnv_calls_a", modelUsed: null, providerName: null, costUsd: null, costState: "pending", inputTokens: null, outputTokens: null, outcome: "started" },
      { ...base, turnId: crypto.randomUUID(), step: 0, at: new Date("2026-12-08T09:00:03Z"), conversationId: "cnv_calls_a", purpose: "embedding", modelUsed: "qwen/embed", providerName: "Wafer", costUsd: "0.5", costState: "unavailable", inputTokens: 7, outputTokens: 0 },
      { ...base, turnId: crypto.randomUUID(), step: 0, conversationId: "cnv_calls_other", costUsd: "9" },
    ]);
    const { calls, truncated } = await callsOfConversation(admin, "cnv_calls_a");
    expect(truncated).toBe(false);
    expect(calls.map(({ at: _at, ...call }) => call)).toEqual([
      { step: 0, purpose: "chat", model: "openai/gpt-x", provider: null, inputTokens: null, outputTokens: null, costUsd: null, costState: "pending", outcome: "started" },
      { step: 1, purpose: "chat", model: "Vendor/Model-B", provider: "River", inputTokens: 40, outputTokens: 9, costUsd: "0.002100000000", costState: "known", outcome: "completed" },
      // A cost that is not known is never handed out, even if the row carries a figure.
      { step: 0, purpose: "embedding", model: "qwen/embed", provider: "Wafer", inputTokens: 7, outputTokens: 0, costUsd: null, costState: "unavailable", outcome: "completed" },
    ]);
  });

  it("cuts a very long conversation and says so", async () => {
    await db.insert(mdlCalls).values(Array.from({ length: 201 }, (_, step) => ({ ...base, turnId: crypto.randomUUID(), step, conversationId: "cnv_calls_long", costUsd: "0.1" })));
    const { calls, truncated } = await callsOfConversation(admin, "cnv_calls_long");
    expect([calls.length, truncated, calls.at(-1)?.step]).toEqual([200, true, 199]);
  });

  it("gives nothing for an unknown or malformed id, and refuses a client scope", async () => {
    expect(await callsOfConversation(admin, "cnv_calls_missing")).toEqual({ calls: [], truncated: false });
    expect(await callsOfConversation(admin, "' or 1=1 --")).toEqual({ calls: [], truncated: false });
    await expect(callsOfConversation(client, "cnv_calls_a")).rejects.toMatchObject({ code: "forbidden" });
  });
});
