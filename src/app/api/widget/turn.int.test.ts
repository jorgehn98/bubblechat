import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { setAdminStatus, updateAgentConfig } from "@/cores/bots";
import { archiveClient } from "@/cores/clients";
import { markContactNotice } from "@/cores/conversations";
import { defineForm } from "@/cores/leads";
import { setBotSpendCap, settleCallJob } from "@/cores/models";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import { registerJob, startSender, stopWorker } from "@/platform/jobs";

import { POST as sessionPost } from "./session/route";
import {
  admin,
  answerWith,
  answerWithToolCalls,
  failMidStream,
  freshIp,
  hang,
  inOrder,
  ORIGIN,
  readBody,
  seed,
  startFakeModel,
  widgetRequest,
  type FakeModel,
  type Seeded,
} from "./_lib/test-kit";
import { POST as turnPost } from "./turn/route";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 4 });
let fake: FakeModel;

beforeAll(async () => {
  // Before the first getEnv() of this file, which caches what it reads.
  fake = await startFakeModel();
  process.env.OPENROUTER_BASE_URL = fake.baseUrl;
  process.env.OPENROUTER_API_KEY = "test-key";
  await runMigrations(url);
  registerJob(settleCallJob.name, async () => {}, settleCallJob.options);
  await startSender({ url });
});

afterAll(async () => {
  await stopWorker({ timeoutMs: 5_000 });
  await fake.close();
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

beforeEach(() => {
  fake.answer = answerWith(["ok"]);
});

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db.execute<T>(query))];

interface Conversation extends Seeded {
  token: string;
}

async function open(): Promise<Conversation> {
  const seeded = await seed();
  const response = await sessionPost(
    widgetRequest("POST", "session", { origin: ORIGIN, ip: freshIp(), body: { appearanceId: seeded.appearanceId, language: "en" } }),
  );
  const { token } = (await response.json()) as { token: string };
  return { ...seeded, token };
}

const turn = (token: string | undefined, body: unknown, { origin = ORIGIN, ip = freshIp() }: { origin?: string | null; ip?: string | null } = {}) =>
  turnPost(
    widgetRequest("POST", "turn", {
      origin: origin ?? undefined,
      ip: ip ?? undefined,
      ...(token === undefined ? {} : { token }),
      ...(body === undefined ? {} : { body }),
    }),
  );

const say = (conversation: Conversation, text: string) => turn(conversation.token, { text, language: "en" });

const messages = async (appearanceId: string) =>
  (
    await rows<{ role: string; text: string; complete: boolean }>(sql`
      select m.role, m.text, m.complete from cnv_messages m join cnv_conversations c on c.id = m.conversation_id
      where c.appearance_id = ${appearanceId} order by m.id`)
  ).map(({ role, text, complete }) => [role, text, complete]);

const callsOf = (botId: string) =>
  rows<{ client_id: string; bot_id: string; conversation_id: string; appearance_id: string; purpose: string; outcome: string; cost_state: string }>(
    sql`select client_id, bot_id, conversation_id, appearance_id, purpose, outcome, cost_state from mdl_calls where bot_id = ${botId} order by step`,
  );

const incompleteEvents = (conversation: Conversation) =>
  rows(sql`select level, subject_type, data from plt_events where code = 'agent.answer_incomplete' and client_id = ${conversation.clientId} order by id`);

const conversationId = async (appearanceId: string) =>
  (await rows<{ id: string }>(sql`select id from cnv_conversations where appearance_id = ${appearanceId}`))[0]?.id;

/** Captures what the turn logs, to check no visitor text or answer reached a log. */
function capturingLogs() {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  return {
    text: () => JSON.stringify([...error.mock.calls, ...warn.mock.calls]),
    restore() {
      error.mockRestore();
      warn.mockRestore();
    },
  };
}

/** The system message of the newest request to the model, as JSON. */
const lastSystemPrompt = () => JSON.stringify(((fake.requests.at(-1)?.body.messages ?? []) as unknown[])[0]);

describe("a turn that goes well", () => {
  it("streams the answer with the contract's headers, after storing the visitor's message and before ending it stores the answer", async () => {
    const conversation = await open();
    let storedWhenModelWasCalled: unknown[][] = [];
    fake.answer = async (res, request) => {
      storedWhenModelWasCalled = await messages(conversation.appearanceId);
      await answerWith(["Hello", ", ", "world"])(res, request);
    };
    const response = await say(conversation, "  Good morning  ");

    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
      "access-control-allow-origin": ORIGIN,
      "access-control-expose-headers": "Retry-After, X-BubbleChat-Message-Ref",
      vary: "Origin",
    });
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    const messageRef = response.headers.get("x-bubblechat-message-ref");
    expect(messageRef).toMatch(/^[A-Za-z0-9_-]{32}$/);

    expect(await readBody(response)).toEqual({ text: "Hello, world" });
    const [stored] = await rows<{ ref: string }>(sql`select m.ref from cnv_messages m join cnv_conversations c on c.id = m.conversation_id where c.appearance_id = ${conversation.appearanceId} and m.role = 'assistant'`);
    expect(stored?.ref).toBe(messageRef);
    // The visitor's message was already stored when the model was called, trimmed.
    expect(storedWhenModelWasCalled).toEqual([["user", "Good morning", true]]);
    // The stream ended only after the answer was stored: no waiting here.
    expect(await messages(conversation.appearanceId)).toEqual([
      ["user", "Good morning", true],
      ["assistant", "Hello, world", true],
    ]);
  });

  it("attributes the model call to the client, the bot, the conversation and the appearance, and settles it before the stream ends", async () => {
    const conversation = await open();
    await readBody(await say(conversation, "Hi"));
    expect(await callsOf(conversation.botId)).toEqual([
      {
        client_id: conversation.clientId,
        bot_id: conversation.botId,
        conversation_id: await conversationId(conversation.appearanceId),
        appearance_id: conversation.appearanceId,
        purpose: "chat",
        outcome: "completed",
        cost_state: "known",
      },
    ]);
  });

  it("sends the model the rendered prompt, the bot's models, no token cap and the conversation so far", async () => {
    const conversation = await open();
    await readBody(await say(conversation, "First question"));
    fake.answer = answerWith(["Second answer"]);
    const before = fake.requests.length;
    await readBody(await say(conversation, "Second question"));

    const request = fake.requests[before];
    expect(request?.body).toMatchObject({
      model: "openai/gpt-x",
      models: ["anthropic/claude-y"],
      stream: true,
      provider: { data_collection: "deny" },
      // A conversation that does not fit the model is OpenRouter's to shorten.
      plugins: [{ id: "context-compression" }],
    });
    // The bot has no limits set: nothing of the kind is sent (BOT-D12).
    for (const key of ["max_tokens", "max_completion_tokens", "reasoning"]) expect(request?.body).not.toHaveProperty(key);
    const sent = JSON.stringify(request?.body.messages);
    expect(sent).toContain("You help visitors of Acme. Answer in English (en).");
    expect(sent).toContain("Never claim or imply that you are a human");
    expect(((request?.body.messages ?? []) as { role: string; content: unknown }[]).slice(1).map(({ role, content }) => [role, content])).toEqual([
      ["user", "First question"],
      ["assistant", "ok"],
      ["user", "Second question"],
    ]);
  });

  it("sends the provider the bot pins with the data policy, and nothing more without one (BOT-D13)", async () => {
    const conversation = await open();
    await updateAgentConfig(admin, conversation.botId, { provider: "deepinfra", providerOnly: true });
    const before = fake.requests.length;
    await readBody(await say(conversation, "Hola"));
    expect(fake.requests[before]?.body.provider).toEqual({ data_collection: "deny", only: ["deepinfra"] });

    await updateAgentConfig(admin, conversation.botId, { providerOnly: false });
    await readBody(await say(conversation, "Otra"));
    expect(fake.requests.at(-1)?.body.provider).toEqual({ data_collection: "deny", order: ["deepinfra"] });

    await updateAgentConfig(admin, conversation.botId, { provider: null });
    await readBody(await say(conversation, "Y otra"));
    expect(fake.requests.at(-1)?.body.provider).toEqual({ data_collection: "deny" });
  });

  it("tells the model how to show a picture, and from which hosts, only when the bot has some (BOT-D15)", async () => {
    const conversation = await open();
    await readBody(await say(conversation, "Hola"));
    expect(lastSystemPrompt()).not.toContain("picture");
    await updateAgentConfig(admin, conversation.botId, { imageHosts: ["img.example.com", "cdn.example.org"] });
    await readBody(await say(conversation, "Otra"));
    expect(lastSystemPrompt()).toContain("Only pictures of these hosts are shown: img.example.com, cdn.example.org.");
  });

  it("sends the whole conversation, however long, and only the newest messages when the bot sets a window", async () => {
    const conversation = await open();
    for (let index = 0; index < 13; index++) await readBody(await say(conversation, `Question ${index}`));
    const roles = (index: number) => ((fake.requests[index]?.body.messages ?? []) as { role: string; content: unknown }[]).slice(1);

    // 13 questions and 12 answers before the last one: more than the 20 messages a turn used to send.
    const whole = fake.requests.length - 1;
    expect(roles(whole)).toHaveLength(25);
    expect(roles(whole)[0]).toEqual({ role: "user", content: "Question 0" });

    await updateAgentConfig(admin, conversation.botId, { historyMessages: 4 });
    await readBody(await say(conversation, "Question 13"));
    expect(roles(fake.requests.length - 1).map(({ content }) => content)).toEqual(["Question 12", "ok", "Question 13"]);

    await updateAgentConfig(admin, conversation.botId, { historyMessages: null });
    await readBody(await say(conversation, "Question 14"));
    expect(roles(fake.requests.length - 1)).toHaveLength(29);
  });

  it("sends the output limit and the reasoning effort the bot sets, as set, and stops sending them when the admin clears them", async () => {
    const conversation = await open();
    await updateAgentConfig(admin, conversation.botId, { maxOutputTokens: 1500, reasoningEffort: "xhigh" });
    await readBody(await say(conversation, "With limits"));
    expect(fake.requests.at(-1)?.body).toMatchObject({ max_tokens: 1500, reasoning: { effort: "xhigh" } });

    await updateAgentConfig(admin, conversation.botId, { maxOutputTokens: null, reasoningEffort: null });
    await readBody(await say(conversation, "Without them"));
    for (const key of ["max_tokens", "reasoning"]) expect(fake.requests.at(-1)?.body).not.toHaveProperty(key);
  });

  it("accepts 2000 UTF-16 code units after trim and refuses 2001, without calling the model or storing anything", async () => {
    const conversation = await open();
    const requests = fake.requests.length;
    for (const text of ["a".repeat(2001), `  ${"a".repeat(2001)}`, "😀".repeat(1001)]) {
      const response = await say(conversation, text);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: "invalid" } });
      expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    }
    expect(fake.requests).toHaveLength(requests);
    expect(await messages(conversation.appearanceId)).toEqual([]);

    const ok = await say(conversation, `  ${"a".repeat(2000)}  `);
    expect(ok.status).toBe(200);
    expect((await readBody(ok)).text).toBe("ok");
    expect(await messages(conversation.appearanceId)).toEqual([
      ["user", "a".repeat(2000), true],
      ["assistant", "ok", true],
    ]);
  });

  it.each([
    ["an empty text", { text: "", language: "en" }],
    ["a blank text", { text: " \n\t ", language: "en" }],
    ["a text that is not a string", { text: 5, language: "en" }],
    ["no text", { language: "en" }],
    ["no language", { text: "Hi" }],
    ["a language that is not a string", { text: "Hi", language: 5 }],
    ["a language of 36 characters", { text: "Hi", language: "e".repeat(36) }],
    ["a NUL character", { text: "Hi\u0000there", language: "en" }],
    ["an unpaired surrogate", { text: "Hi \ud800", language: "en" }],
  ])("refuses %s with 400 invalid, without calling the model, and the next turn is not blocked", async (_, body) => {
    const conversation = await open();
    const requests = fake.requests.length;
    const response = await turn(conversation.token, body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "invalid" } });
    expect(fake.requests).toHaveLength(requests);
    expect(await messages(conversation.appearanceId)).toEqual([]);
    expect((await say(conversation, "Hi")).status).toBe(200);
  });
});

describe("a turn that is not allowed", () => {
  it.each([["a NUL character", "Hi\u0000there"], ["an unpaired surrogate", "Hi \ud800"]])(
    "refuses %s as invalid before touching the database: a bad token does not even get a 401",
    async (_, text) => {
      const response = await turn("not-a-token", { text, language: "en" });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: "invalid" } });
    },
  );

  it("rejects the 6001st request of an IP in the hour before reading its body, readable by the origin", async () => {
    const ip = freshIp();
    // The token is bad: what counts is that the read budget is spent before anything else is looked at.
    for (let i = 0; i < 6000; i++) expect((await turn("not-a-token", { text: "Hi", language: "en" }, { ip })).status).toBe(401);
    const response = await turn("not-a-token", "{not json", { ip });
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: { code: "rate_limited" } });
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(3500);
  });

  it("answers 401 for every bad token or origin, 403 without Origin and 400 for a bad body, calling no model", async () => {
    const conversation = await open();
    const requests = fake.requests.length;
    const cases = [
      { response: await turn(undefined, { text: "Hi", language: "en" }), status: 401, code: "unauthorized" },
      { response: await turn("not-a-token", { text: "Hi", language: "en" }), status: 401, code: "unauthorized" },
      { response: await turn(conversation.token, { text: "Hi", language: "en" }, { origin: "https://evil.example" }), status: 401, code: "unauthorized" },
      { response: await turn(conversation.token, "{not json"), status: 400, code: "invalid" },
      { response: await turn(conversation.token, "[]"), status: 400, code: "invalid" },
      { response: await turn(conversation.token, JSON.stringify({ text: "x".repeat(20_000), language: "en" })), status: 400, code: "invalid" },
      { response: await turn(conversation.token, undefined), status: 400, code: "invalid" },
    ];
    for (const { response, status, code } of cases) {
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error: { code } });
      expect(response.headers.get("access-control-expose-headers")).toBe("Retry-After, X-BubbleChat-Message-Ref");
    }
    const noOrigin = await turn(conversation.token, { text: "Hi", language: "en" }, { origin: null });
    expect(noOrigin.status).toBe(403);
    expect(await noOrigin.json()).toEqual({ error: { code: "origin_denied" } });
    expect(noOrigin.headers.get("access-control-allow-origin")).toBeNull();
    expect(fake.requests).toHaveLength(requests);
    expect(await messages(conversation.appearanceId)).toEqual([]);
  });

  it("answers 409 with the status when the bot is paused or the client archived, without calling the model or storing the message", async () => {
    const paused = await open();
    await setAdminStatus(admin, paused.botId, "paused");
    const archived = await open();
    await archiveClient(admin, archived.clientId);
    const requests = fake.requests.length;

    const first = await say(paused, "Hello");
    expect(first.status).toBe(409);
    expect(await first.json()).toEqual({
      error: { code: "not_active" },
      status: { state: "paused", message: "The assistant is paused right now. Please try again later." },
    });
    expect(first.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const second = await say(archived, "Hello");
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: { code: "not_active" }, status: { state: "unavailable" } });

    expect(fake.requests).toHaveLength(requests);
    expect(await messages(paused.appearanceId)).toEqual([]);
    expect(await messages(archived.appearanceId)).toEqual([]);
    expect(await callsOf(paused.botId)).toEqual([]);

    await setAdminStatus(admin, paused.botId, "active");
    expect((await say(paused, "Hello")).status).toBe(200);
  });

  it("fails closed with a 500 when the client IP cannot be told", async () => {
    const conversation = await open();
    const requests = fake.requests.length;
    const logged = capturingLogs();
    try {
      const response = await turn(conversation.token, { text: "Hi", language: "en" }, { ip: null });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: { code: "internal" } });
      expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    } finally {
      logged.restore();
    }
    expect(fake.requests).toHaveLength(requests);
    expect(await messages(conversation.appearanceId)).toEqual([]);
  });
});

describe("an answer the model did not finish", () => {
  it.each([
    ["length", "length"],
    ["content_filter", "content_filter"],
    // OpenRouter's own, with no error object in the stream.
    ["error", "error"],
    // The stream ended without ever saying why: it was interrupted.
    [null, "error"],
  ])("ends in an error and is stored incomplete when the provider stops with %s", async (finishReason, reason) => {
    const conversation = await open();
    fake.answer = answerWith(["the third ", "cu"], undefined, finishReason);
    const response = await say(conversation, "A long one");
    expect(response.status).toBe(200);
    const body = await readBody(response);
    expect(body.text).toBe("the third cu");
    expect(body.error).toBeDefined();
    expect(await messages(conversation.appearanceId)).toEqual([
      ["user", "A long one", true],
      ["assistant", "the third cu", false],
    ]);
    // The provider call itself finished and was billed.
    expect(await callsOf(conversation.botId)).toMatchObject([{ outcome: "completed", cost_state: "known" }]);
    expect(await incompleteEvents(conversation)).toEqual([
      { level: "warn", subject_type: "conversation", data: { botId: conversation.botId, model: "openai:gpt-x", reason, empty: false } },
    ]);
  });

  it("takes a reason of the provider's own as a normal end", async () => {
    const conversation = await open();
    fake.answer = answerWith(["Done."], undefined, "eos");
    expect(await readBody(await say(conversation, "Hi"))).toEqual({ text: "Done." });
    expect(await messages(conversation.appearanceId)).toContainEqual(["assistant", "Done.", true]);
    expect(await incompleteEvents(conversation)).toEqual([]);
  });

  // A reasoning model can spend the whole output limit thinking: billed, `completed`, and not a word.
  it.each([
    ["length", "length"],
    ["stop", "no_text"],
  ])("is a failed turn that leaves an event when it ends with %s and no text at all", async (finishReason, reason) => {
    const conversation = await open();
    fake.answer = answerWith([], undefined, finishReason);
    const logged = capturingLogs();
    try {
      const response = await say(conversation, "Sixty questions, please");
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: { code: "internal" } });
      expect(logged.text()).not.toContain("Sixty questions");
    } finally {
      logged.restore();
    }
    expect(await messages(conversation.appearanceId)).toEqual([["user", "Sixty questions, please", true]]);
    expect(await incompleteEvents(conversation)).toEqual([
      { level: "warn", subject_type: "conversation", data: { botId: conversation.botId, model: "openai:gpt-x", reason, empty: true } },
    ]);
    // The lock was released.
    fake.answer = answerWith(["ok"]);
    expect((await say(conversation, "Again")).status).toBe(200);
  });

  it("neither stores nor sends back to the model an answer of only spaces", async () => {
    const conversation = await open();
    fake.answer = answerWith([" ", "\n\n"]);
    expect((await readBody(await say(conversation, "First"))).error).toBeDefined();
    expect(await messages(conversation.appearanceId)).toEqual([["user", "First", true]]);

    // One stored before blank answers were left out.
    await db.execute(sql`
      insert into cnv_messages (conversation_id, role, text, complete) values (${await conversationId(conversation.appearanceId)}, 'assistant', ${"\n"}, false)`);
    fake.answer = answerWith(["ok"]);
    await readBody(await say(conversation, "Second"));

    const sent = (fake.requests.at(-1)?.body.messages ?? []) as { role: string }[];
    expect(sent.map(({ role }) => role)).toEqual(["system", "user", "user"]);
  });
});

describe("limits", () => {
  it("rejects a second turn while one runs, then admits one as soon as the first stream has ended", async () => {
    const conversation = await open();
    const slow = hang("Wait");
    fake.answer = slow.answer;
    const first = await say(conversation, "Slow one");
    await slow.started;
    const reader = first.body?.getReader();
    expect(new TextDecoder().decode((await reader?.read())?.value)).toBe("Wait");

    const requests = fake.requests.length;
    const second = await say(conversation, "Too soon");
    expect(second.status).toBe(429);
    expect(await second.json()).toEqual({ error: { code: "rate_limited" } });
    expect(second.headers.get("retry-after")).toBe("2");
    expect(second.headers.get("access-control-expose-headers")).toBe("Retry-After, X-BubbleChat-Message-Ref");
    expect(second.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(fake.requests).toHaveLength(requests);
    expect(await messages(conversation.appearanceId)).toEqual([["user", "Slow one", true]]);

    slow.release();
    while (!(await reader?.read())?.done) {
      // drain until the stream ends
    }
    fake.answer = answerWith(["Now it is fine"]);
    const third = await say(conversation, "Again");
    expect(third.status).toBe(200);
    expect((await readBody(third)).text).toBe("Now it is fine");
    expect((await messages(conversation.appearanceId)).map(([role, text]) => [role, text])).toEqual([
      ["user", "Slow one"],
      ["assistant", "Wait"],
      ["user", "Again"],
      ["assistant", "Now it is fine"],
    ]);
  });

  it("rejects the 21st turn of a session in ten minutes with Retry-After", async () => {
    const conversation = await open();
    for (let i = 0; i < 20; i++) expect((await readBody(await say(conversation, `Turn ${i}`))).text).toBe("ok");
    const requests = fake.requests.length;
    const response = await say(conversation, "One too many");
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(590);
    expect(Number(response.headers.get("retry-after"))).toBeLessThanOrEqual(600);
    expect(fake.requests).toHaveLength(requests);
    expect(await messages(conversation.appearanceId)).toHaveLength(40);
  });
});

describe("a bot with a spend cap", () => {
  it("answers as many turns at once as its cap has room for, and more when they end", async () => {
    const seeded = await seed();
    const visit = async (): Promise<Conversation> => {
      const response = await sessionPost(
        widgetRequest("POST", "session", { origin: ORIGIN, ip: freshIp(), body: { appearanceId: seeded.appearanceId, language: "en" } }),
      );
      return { ...seeded, token: ((await response.json()) as { token: string }).token };
    };
    await setBotSpendCap(admin, { clientId: seeded.clientId, botId: seeded.botId, monthlyUsd: "1" });
    // A turn of this bot costs 0.20 USD: two at once fit under the hourly ceiling of 0.50, and a third does not.
    await db.execute(sql`
      insert into mdl_calls (turn_id, step, client_id, bot_id, purpose, key_mode, model_requested, outcome, cost_state, cost_usd, at)
      values (gen_random_uuid(), 0, ${seeded.clientId}, ${seeded.botId}, 'chat', 'instance', 'openai/gpt-x', 'completed', 'known', 0.2, now() - interval '2 hours')`);
    const visitors = await Promise.all(Array.from({ length: 6 }, visit));
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => (release = resolve));
    fake.answer = async (res, request) => {
      await waiting;
      await answerWith(["ok"])(res, request);
    };
    const before = fake.requests.length;

    const first = say(visitors[0]!, "Hi");
    await vi.waitFor(() => expect(fake.requests).toHaveLength(before + 1));
    // A refusal for another reason takes no room.
    for (let attempt = 0; attempt < 3; attempt += 1) expect((await say(visitors[0]!, "Again")).status).toBe(429);
    let refused = 0;
    const rest = visitors.slice(1).map(async (visitor) => {
      const response = await say(visitor, "Hi");
      if (response.status === 409) refused += 1;
      return response;
    });
    await vi.waitFor(() => expect([fake.requests.length - before, refused]).toEqual([2, 4]));
    release();
    const responses = await Promise.all([first, ...rest]);
    expect(responses.map(({ status }) => status).toSorted()).toEqual([200, 200, 409, 409, 409, 409]);
    expect(await responses.find(({ status }) => status === 409)?.json()).toMatchObject({ error: { code: "not_active" }, status: { state: "limit_reached" } });
    expect(fake.requests).toHaveLength(before + 2);
    for (const response of responses.filter(({ status }) => status === 200)) await readBody(response);

    fake.answer = answerWith(["ok"]);
    const later = await say(visitors[1]!, "And now?");
    expect(later.status).toBe(200);
    await readBody(later);
  });
});

describe("a turn that fails", () => {
  it("errors the response when the model fails midway, stores the partial answer as incomplete and frees the session", async () => {
    const conversation = await open();
    fake.answer = failMidStream(["Ho", "la"]);
    const logged = capturingLogs();
    try {
      const response = await say(conversation, "Private question");
      expect(response.status).toBe(200);
      const body = await readBody(response);
      expect(body.error).toBeDefined();
      expect(body.text).toBe("Hola");
      expect(await messages(conversation.appearanceId)).toEqual([
        ["user", "Private question", true],
        ["assistant", "Hola", false],
      ]);
      expect((await callsOf(conversation.botId)).map((call) => call.outcome)).toEqual(["failed"]);
      expect(logged.text()).not.toMatch(/Private question|Hola/);
    } finally {
      logged.restore();
    }
    fake.answer = answerWith(["Recovered"]);
    expect((await readBody(await say(conversation, "Retry"))).text).toBe("Recovered");
  });

  it.each([500, 402])(
    "answers a 500 internal JSON, readable by the origin, when the model refuses the call with HTTP %i; the visitor's message stays and the next turn is not blocked",
    async (status) => {
      const conversation = await open();
      fake.answer = (res) => {
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: status, message: "refused" } }));
      };
      const logged = capturingLogs();
      try {
        const response = await say(conversation, "Will it be lost?");
        expect(response.status).toBe(500);
        expect(await response.json()).toEqual({ error: { code: "internal" } });
        expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
        expect(response.headers.get("content-type")).toMatch(/^application\/json/);
        expect(await messages(conversation.appearanceId)).toEqual([["user", "Will it be lost?", true]]);
        expect(logged.text()).toContain(`failed before answering: http_${status}`);
        expect(logged.text()).not.toContain("Will it be lost?");
      } finally {
        logged.restore();
      }
      fake.answer = answerWith(["Back"]);
      expect((await readBody(await say(conversation, "Again"))).text).toBe("Back");
    },
  );

  it("stops the model call when the visitor goes away, stores what was said as incomplete and frees the session", async () => {
    const conversation = await open();
    const slow = hang("Half an ans");
    fake.answer = slow.answer;
    const response = await say(conversation, "Question");
    await slow.started;
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await slow.closed;
    await vi.waitFor(async () => {
      expect(await messages(conversation.appearanceId)).toEqual([
        ["user", "Question", true],
        ["assistant", "Half an ans", false],
      ]);
    });
    fake.answer = answerWith(["Fine"]);
    await vi.waitFor(async () => expect((await say(conversation, "Next")).status).toBe(200));
  });

  it("stops the model call when the request's own signal aborts", async () => {
    const conversation = await open();
    const slow = hang("Partial");
    fake.answer = slow.answer;
    const controller = new AbortController();
    const request = new Request("http://localhost:3000/api/widget/turn", {
      method: "POST",
      headers: { origin: ORIGIN, authorization: `Bearer ${conversation.token}`, "x-forwarded-for": freshIp(), "content-type": "application/json" },
      body: JSON.stringify({ text: "Question", language: "en" }),
      signal: controller.signal,
    });
    const response = await turnPost(request);
    await slow.started;
    const reader = response.body?.getReader();
    // The model's text has reached the visitor before the connection drops.
    expect(new TextDecoder().decode((await reader?.read())?.value)).toBe("Partial");
    controller.abort();
    await slow.closed;
    // The answer was cut short, so the body errors: it never ends as if it were whole.
    await expect(reader?.read()).rejects.toThrow("answer_incomplete");
    await vi.waitFor(async () => {
      expect(await messages(conversation.appearanceId)).toEqual([
        ["user", "Question", true],
        ["assistant", "Partial", false],
      ]);
    });
  });

  it("ignores an answer that finishes after its conversation was deleted, and frees nothing else", async () => {
    const conversation = await open();
    const slow = hang("Late");
    fake.answer = slow.answer;
    const response = await say(conversation, "Question");
    await slow.started;
    await db.execute(sql`delete from cnv_conversations where appearance_id = ${conversation.appearanceId}`);
    const logged = capturingLogs();
    try {
      slow.release();
      expect((await readBody(response)).error).toBeUndefined();
      expect(logged.text()).not.toContain("was not stored");
    } finally {
      logged.restore();
    }
    expect(await rows(sql`select 1 from plt_events where code = 'agent.answer_not_stored' and client_id = ${conversation.clientId}`)).toEqual([]);
  });

  it("logs and records an event, never the text, when the answer cannot be stored, and still ends the stream", async () => {
    const conversation = await open();
    const slow = hang("Answer that cannot be saved");
    fake.answer = slow.answer;
    const response = await say(conversation, "Question");
    await slow.started;
    const logged = capturingLogs();
    try {
      await db.execute(sql`alter table cnv_messages rename to cnv_messages_off`);
      try {
        slow.release();
        expect((await readBody(response)).error).toBeUndefined();
      } finally {
        await db.execute(sql`alter table cnv_messages_off rename to cnv_messages`);
      }
      expect(logged.text()).toContain(`Answer of conversation ${await conversationId(conversation.appearanceId)} was not stored: 42P01`);
      expect(logged.text()).not.toMatch(/cannot be saved|Question/);
    } finally {
      logged.restore();
    }
    expect(
      await rows(sql`select subject_type, subject_id from plt_events where code = 'agent.answer_not_stored' and client_id = ${conversation.clientId}`),
    ).toEqual([{ subject_type: "conversation", subject_id: await conversationId(conversation.appearanceId) }]);
    fake.answer = answerWith(["Fine"]);
    expect((await say(conversation, "Next")).status).toBe(200);
  });
});

describe("when the usage record fails", () => {
  it("answers 500, calls no model and keeps the visitor's message, if the first record cannot be written", async () => {
    const conversation = await open();
    const requests = fake.requests.length;
    const logged = capturingLogs();
    let response: Response;
    try {
      await db.execute(sql`alter table mdl_calls rename to mdl_calls_off`);
      try {
        response = await say(conversation, "Do not lose me");
      } finally {
        await db.execute(sql`alter table mdl_calls_off rename to mdl_calls`);
      }
      expect(logged.text()).not.toContain("Do not lose me");
    } finally {
      logged.restore();
    }
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: { code: "internal" } });
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(fake.requests).toHaveLength(requests);
    expect(await messages(conversation.appearanceId)).toEqual([["user", "Do not lose me", true]]);
    expect((await say(conversation, "Again")).status).toBe(200);
  });

  it("still streams and stores the answer if settling the record fails, and models queues the job and the event", async () => {
    const conversation = await open();
    // A test-only trigger on this bot's rows: the first write succeeds, the settlement update fails.
    await db.execute(sql.raw(`create function agent_test_block_update() returns trigger language plpgsql as $$ begin raise exception 'settlement blocked'; end $$`));
    await db.execute(
      sql.raw(`create trigger agent_test_block_update before update on mdl_calls for each row when (old.bot_id = '${conversation.botId}') execute function agent_test_block_update()`),
    );
    try {
      fake.answer = answerWith(["Still here"], "gen-agent-queued");
      const response = await say(conversation, "Question");
      expect(response.status).toBe(200);
      expect(await readBody(response)).toEqual({ text: "Still here" });
      expect(await messages(conversation.appearanceId)).toEqual([
        ["user", "Question", true],
        ["assistant", "Still here", true],
      ]);
      const [call] = await rows<{ turn_id: string; outcome: string }>(sql`select turn_id, outcome from mdl_calls where bot_id = ${conversation.botId}`);
      expect(call?.outcome).toBe("started");
      expect(await rows(sql`select code, level, data from plt_events where client_id = ${conversation.clientId} and code = 'models.record_failed'`)).toEqual([
        { code: "models.record_failed", level: "error", data: { botId: conversation.botId, errorCode: "P0001" } },
      ]);
      const jobs = await rows<{ data: Record<string, unknown> }>(
        sql`select data from pgboss.job where name = ${settleCallJob.name} and data->>'turnId' = ${call?.turn_id ?? ""}`,
      );
      expect(jobs.map((job) => job.data)).toEqual([{ turnId: call?.turn_id, step: 0, generationId: "gen-agent-queued" }]);
    } finally {
      await db.execute(sql`drop trigger agent_test_block_update on mdl_calls`);
      await db.execute(sql`drop function agent_test_block_update()`);
    }
  });
});

const RS = "\u001E";

/** A conversation whose bot has a contact form and that has already shown the notice, so save_contact keeps what it is given. */
async function withForm(): Promise<Conversation> {
  const conversation = await open();
  await defineForm(admin, conversation.botId, { enabled: true, fields: [{ key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true }] });
  await markContactNotice((await conversationId(conversation.appearanceId))!);
  return conversation;
}

/** The model saves the contact, then answers with `then`. */
const saving = (email: string, then: string[] = ["Saved."]) =>
  inOrder([answerWithToolCalls([{ id: "s1", name: "save_contact", args: { fields: { email } } }]), answerWith(then)]);

const ask = (conversation: Conversation, extra: Record<string, unknown>) => turn(conversation.token, { text: "ana@example.com", language: "en", ...extra });

const revisions = async (conversation: Conversation) =>
  (
    await rows<{ revision: number }>(sql`
      select l.revision from led_leads l join cnv_conversations c on c.id = l.conversation_id where c.appearance_id = ${conversation.appearanceId}`)
  ).map((lead) => lead.revision);

describe("the epilogue of a turn (AGT-D20)", () => {
  it("ends a whole answer with U+001E and {\"contact\":\"created\"} when asked and the turn created the contact, and only then", async () => {
    const conversation = await withForm();
    fake.answer = saving("ana@example.com");
    expect(await readBody(await ask(conversation, { epilogue: true }))).toEqual({ text: `Saved.${RS}{"contact":"created"}` });
    expect((await messages(conversation.appearanceId)).at(-1)).toEqual(["assistant", "Saved.", true]);

    // The same contact again, a corrected one and a turn that saves nothing: none of them created it.
    for (const answer of [saving("ana@example.com"), saving("ana.maria@example.com"), answerWith(["Anything else?"])]) {
      fake.answer = answer;
      const body = await readBody(await ask(conversation, { epilogue: true }));
      expect(body.error).toBeUndefined();
      expect(body.text).not.toContain(RS);
    }
    expect(await revisions(conversation)).toEqual([2]);
  });

  it.each([["absent", {}], ["false", { epilogue: false }], ['"true"', { epilogue: "true" }], ["1", { epilogue: 1 }]])(
    "sends today's body byte for byte, the model's U+001E included, when epilogue is %s, even if the turn created the contact",
    async (_, extra) => {
      const conversation = await withForm();
      fake.answer = saving("ana@example.com", ["Saved", RS, "."]);
      const response = await ask(conversation, extra);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new TextEncoder().encode(`Saved${RS}.`));
      expect(await revisions(conversation)).toEqual([1]);
    },
  );

  it("keeps the model's own U+001E out of the body when asked, so it cannot fake an epilogue, and stores the answer as written", async () => {
    const conversation = await open();
    fake.answer = answerWith([`Fi${RS}ne`, `${RS}{"contact":"created"}`]);
    expect(await readBody(await ask(conversation, { epilogue: true }))).toEqual({ text: 'Fine{"contact":"created"}' });
    expect((await messages(conversation.appearanceId)).at(-1)).toEqual(["assistant", `Fi${RS}ne${RS}{"contact":"created"}`, true]);
  });

  it("treats an answer of nothing but U+001E as empty when asked: a 500 like any answer without text, never a clean close, epilogue or not", async () => {
    const conversation = await withForm();
    fake.answer = saving("ana@example.com", [RS, RS]);
    const logged = capturingLogs();
    try {
      const response = await ask(conversation, { epilogue: true });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: { code: "internal" } });
    } finally {
      logged.restore();
    }
    expect(await revisions(conversation)).toEqual([1]);
    expect((await messages(conversation.appearanceId)).at(-1)).toEqual(["assistant", `${RS}${RS}`, false]);
    expect(await incompleteEvents(conversation)).toEqual([
      { level: "warn", subject_type: "conversation", data: { botId: conversation.botId, model: "openai:gpt-x", reason: "no_text", empty: true } },
    ]);
  });

  it("sends none when the turn that created the contact ends in error: the stream still errors and the lead is kept", async () => {
    const conversation = await withForm();
    fake.answer = inOrder([answerWithToolCalls([{ id: "s1", name: "save_contact", args: { fields: { email: "ana@example.com" } } }]), failMidStream(["Sav"])]);
    const logged = capturingLogs();
    try {
      const body = await readBody(await ask(conversation, { epilogue: true }));
      expect(body.error).toBeDefined();
      expect(body.text).toBe("Sav");
    } finally {
      logged.restore();
    }
    expect(await revisions(conversation)).toEqual([1]);
  });
});
