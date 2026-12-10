import { randomUUID } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { createAppearance } from "@/cores/appearances";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import type { Scope } from "@/platform/domain";

/** Helpers of the integration tests of the widget routes: a fake OpenRouter and the seeding of a bot with its appearance. */

export const admin: Scope = { kind: "admin", userId: randomUUID() };

export const ORIGIN = "https://acme.example";

export interface Seeded {
  clientId: string;
  botId: string;
  appearanceId: string;
}

export async function seed(extra: { domains?: string[]; systemPrompt?: string; name?: string } = {}): Promise<Seeded> {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const botId = (
    await createBot(admin, {
      clientId,
      name: "Bot",
      systemPrompt: extra.systemPrompt ?? "You help visitors of {{brand_name}}. Answer in {{language}}.",
      model: "openai/gpt-x",
      fallbackModels: ["anthropic/claude-y"],
    })
  ).id;
  const { id: appearanceId } = await createAppearance(admin, botId, {
    name: extra.name ?? "Acme",
    domains: extra.domains ?? ["acme.example"],
    accent: "#5b5bd6",
    theme: "auto",
    position: "right",
  });
  return { clientId, botId, appearanceId };
}

/** An IP of the documentation range that no other test of the file has used, so limits never collide. */
let ips = 0;
export function freshIp(): string {
  ips += 1;
  return `198.51.${Math.floor(ips / 250)}.${(ips % 250) + 1}`;
}

export interface FakeRequest {
  body: {
    model: string;
    models?: string[];
    max_tokens?: number;
    reasoning?: { effort?: string };
    plugins?: unknown[];
    messages: { role: string; content?: unknown; tool_calls?: unknown }[];
    tools?: unknown[];
    tool_choice?: unknown;
    provider?: Record<string, unknown>;
  };
}

export type Answer = (res: ServerResponse, request: FakeRequest) => void | Promise<void>;

const writeEvent = (res: ServerResponse, data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);

/** An OpenRouter SSE answer: text deltas, a finish chunk and a usage chunk. */
export function answerWith(text: string[], id = `gen-${randomUUID()}`, finishReason: string | null = "stop"): Answer {
  return (res) => {
    const head = { id, model: "openai/gpt-x", provider: "OpenAI" };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const content of text) writeEvent(res, { ...head, choices: [{ index: 0, delta: { role: "assistant", content } }] });
    writeEvent(res, { ...head, choices: [{ index: 0, delta: { content: "" }, finish_reason: finishReason }] });
    writeEvent(res, { ...head, choices: [], usage: { prompt_tokens: 10, completion_tokens: 25, total_tokens: 35, cost: 0.001 } });
    res.end("data: [DONE]\n\n");
  };
}

export interface FakeToolCall {
  id: string;
  name: string;
  args: unknown;
}

/** A model step that may say something and then asks for tools, as OpenRouter streams it. */
export function answerWithToolCalls(calls: FakeToolCall[], text?: string, id = `gen-${randomUUID()}`): Answer {
  return (res) => {
    const head = { id, model: "openai/gpt-x", provider: "OpenAI" };
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (text) writeEvent(res, { ...head, choices: [{ index: 0, delta: { role: "assistant", content: text } }] });
    const tool_calls = calls.map(({ id: callId, name, args }, index) => ({ index, id: callId, type: "function", function: { name, arguments: JSON.stringify(args) } }));
    writeEvent(res, { ...head, choices: [{ index: 0, delta: { role: "assistant", content: "", tool_calls } }] });
    writeEvent(res, { ...head, choices: [{ index: 0, delta: { content: "" }, finish_reason: "tool_calls" }] });
    writeEvent(res, { ...head, choices: [], usage: { prompt_tokens: 10, completion_tokens: 25, total_tokens: 35, cost: 0.001 } });
    res.end("data: [DONE]\n\n");
  };
}

/** Answers the requests one after the other with the given answers; the last one repeats. */
export function inOrder(answers: Answer[]): Answer {
  let next = 0;
  return (res, request) => answers[Math.min(next++, answers.length - 1)]?.(res, request);
}

/** Some text, then an error inside the stream, as OpenRouter reports a failure after it started answering. */
export function failMidStream(text: string[]): Answer {
  return (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const content of text) writeEvent(res, { id: "gen-midfail", model: "openai/gpt-x", choices: [{ index: 0, delta: { content } }] });
    writeEvent(res, { id: "gen-midfail", model: "openai/gpt-x", error: { code: 502, message: "Provider returned error" }, choices: [] });
    res.end("data: [DONE]\n\n");
  };
}

/** An HTTP error answer, before any text. */
export const refuse: Answer = (res) => {
  res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: 500, message: "boom" } }));
};

/** Sends the first chunk, then waits until `release()`, or until the client goes away (`closed` resolves). */
export function hang(first: string): { answer: Answer; release(): void; closed: Promise<void>; started: Promise<void> } {
  let release!: () => void;
  let started!: () => void;
  let closed!: () => void;
  const waiting = new Promise<void>((resolve) => (release = resolve));
  const startedPromise = new Promise<void>((resolve) => (started = resolve));
  const closedPromise = new Promise<void>((resolve) => (closed = resolve));
  // A generation id is unique in mdl_calls: a shared one would make the second call of a file fail to record.
  const id = `gen-hang-${randomUUID()}`;
  const answer: Answer = async (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    writeEvent(res, { id, model: "openai/gpt-x", choices: [{ index: 0, delta: { content: first } }] });
    started();
    res.on("close", closed);
    await Promise.race([waiting, closedPromise]);
    if (res.destroyed) return;
    writeEvent(res, { id, model: "openai/gpt-x", choices: [{ index: 0, delta: { content: "" }, finish_reason: "stop" }] });
    res.end("data: [DONE]\n\n");
  };
  return { answer, release, closed: closedPromise, started: startedPromise };
}

export interface FakeModel {
  /** The chat requests received, oldest first. */
  requests: FakeRequest[];
  /** What the next requests get. */
  answer: Answer;
  baseUrl: string;
  close(): Promise<void>;
}

/** A local OpenRouter that answers /chat/completions with `answer`. Point OPENROUTER_BASE_URL at `baseUrl` before the first getEnv(). */
export async function startFakeModel(): Promise<FakeModel> {
  const fake: FakeModel = { requests: [], answer: refuse, baseUrl: "", close: async () => {} };
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (req.method === "POST" && req.url === "/api/v1/chat/completions") {
      const request = { body: JSON.parse(Buffer.concat(chunks).toString("utf8")) } as FakeRequest;
      fake.requests.push(request);
      await fake.answer(res, request);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  fake.close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  return fake;
}

/** What a reader gets from a response body: the text, or the error that ended it. */
export async function readBody(response: Response): Promise<{ text: string; error?: unknown }> {
  const reader = response.body?.getReader();
  if (!reader) return { text: "" };
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text: text + decoder.decode() };
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    return { text, error };
  }
}

export function widgetRequest(
  method: "GET" | "POST" | "OPTIONS",
  path: string,
  { origin, ip, token, body, headers = {} }: { origin?: string | undefined; ip?: string | undefined; token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Request {
  const all = new Headers(headers);
  if (origin !== undefined) all.set("origin", origin);
  if (ip !== undefined) all.set("x-forwarded-for", ip);
  if (token !== undefined) all.set("authorization", `Bearer ${token}`);
  let payload: string | undefined;
  if (body !== undefined) {
    payload = typeof body === "string" ? body : JSON.stringify(body);
    all.set("content-type", "application/json");
  }
  const init: RequestInit = { method, headers: all };
  if (payload !== undefined) init.body = payload;
  return new Request(`http://localhost:3000/api/widget/${path}`, init);
}
