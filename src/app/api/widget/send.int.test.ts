import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { setAdminStatus, setBotFeedbackEnabled, updateAgentConfig } from "@/cores/bots";
import type * as Conversations from "@/cores/conversations";
import { updateSettings } from "@/cores/instance";
import { defineForm } from "@/cores/leads";
import { setBotSpendCap } from "@/cores/models";
import { upsertHttpTool } from "@/cores/tools";
import { closeDb, createDb, runMigrations } from "@/platform/db";

import { POST as feedbackPost } from "./feedback/route";
import { GET as historyGet } from "./history/route";
import { POST as sessionPost } from "./session/route";
import { admin, answerWith, answerWithToolCalls, freshIp, hang, inOrder, ORIGIN, readBody, refuse, seed, startFakeModel, widgetRequest, type FakeModel, type Seeded } from "./_lib/test-kit";
import { POST as turnPost } from "./turn/route";

// What a repeated send gets (AGT-D22): the widget repeats a request it does not know the end of, so the answer has to be
// what really happened, and no repetition may pay for an answer, or run a tool, a second time.

// Passes through to the real core; `missed` looks see no turn running, as when it starts right after them.
const looks = vi.hoisted(() => ({ missed: 0 }));
vi.mock("@/cores/conversations", async (original) => {
  const real = await original<typeof Conversations>();
  return { ...real, turnInFlight: (id: string) => (looks.missed > 0 ? ((looks.missed -= 1), false) : real.turnInFlight(id)) };
});

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 4 });
let fake: FakeModel;

beforeAll(async () => {
  // Before the first getEnv() of this file, which caches what it reads.
  fake = await startFakeModel();
  process.env.OPENROUTER_BASE_URL = fake.baseUrl;
  process.env.OPENROUTER_API_KEY = "test-key";
  await runMigrations(url);
});

afterAll(async () => {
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
  id: string;
}

async function visit(seeded: Seeded): Promise<Conversation> {
  const response = await sessionPost(widgetRequest("POST", "session", { origin: ORIGIN, ip: freshIp(), body: { appearanceId: seeded.appearanceId, language: "en" } }));
  const { token } = (await response.json()) as { token: string };
  const [row] = await rows<{ id: string }>(sql`select id from cnv_conversations where appearance_id = ${seeded.appearanceId} order by created_at desc limit 1`);
  return { ...seeded, token, id: row!.id };
}
const open = async () => visit(await seed());

const newSend = () => randomBytes(16).toString("hex");
const post = (c: Conversation, body: Record<string, unknown>) => turnPost(widgetRequest("POST", "turn", { origin: ORIGIN, ip: freshIp(), token: c.token, body: { language: "en", ...body } }));
const send = (c: Conversation, sendId: string, attempt: number, text = "Question", extra: Record<string, unknown> = {}) => post(c, { text, sendId, attempt, ...extra });
const refOf = (response: Response) => response.headers.get("x-bubblechat-message-ref");

/** The status and JSON body of a response that is not an answer. */
const refusal = async (response: Response) => [response.status, await response.json()];

const messages = async (c: Conversation) =>
  (await rows<{ role: string; text: string; complete: boolean; attempt: number | null }>(sql`
    select role, text, complete, send_attempt as attempt from cnv_messages where conversation_id = ${c.id} order by id`)).map(({ role, text, complete, attempt }) => [role, text, complete, attempt]);

const history = async (c: Conversation) =>
  ((await (await historyGet(widgetRequest("GET", "history", { origin: ORIGIN, ip: freshIp(), token: c.token }))).json()) as { messages: Record<string, unknown>[] }).messages;

/** What the newest request sent to the model, without the system prompt. */
const modelRead = () => (fake.requests.at(-1)?.body.messages ?? []).slice(1).map(({ role, content }) => [role, content]);

const cut = (text: string) => answerWith([text], undefined, "length");

/** A send whose first attempt was cut after "Half": its id and the ref of the partial answer. */
async function cutSend(c: Conversation, text = "Question") {
  const sendId = newSend();
  fake.answer = cut("Half");
  const response = await send(c, sendId, 1, text);
  expect((await readBody(response)).error).toBeDefined();
  fake.answer = answerWith(["Whole"]);
  return { sendId, ref: refOf(response) };
}

/** Runs what fails on purpose without its log lines, and checks none has the visitor's text or the answer's. */
async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const value = await run();
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/Question|Half|Whole/);
    return value;
  } finally {
    error.mockRestore();
  }
}

describe("a send the server does not have", () => {
  it("stores the question with its attempt and answers; the history names the send in both messages and the attempt in the question", async () => {
    const c = await open();
    const sendId = newSend();
    const response = await send(c, sendId, 3, "  Question  ");
    expect(await readBody(response)).toEqual({ text: "ok" });
    expect(await messages(c)).toEqual([
      ["user", "Question", true, 3],
      ["assistant", "ok", true, null],
    ]);
    expect(await history(c)).toEqual([
      { role: "user", text: "Question", at: expect.any(String), complete: true, sendId, attempt: 3 },
      { role: "assistant", text: "ok", at: expect.any(String), complete: true, sendId, ref: refOf(response) },
    ]);
  });

  it("does not know a send of another conversation, whose answer it never gives", async () => {
    const seeded = await seed();
    const [mine, other] = [await visit(seeded), await visit(seeded)];
    const sendId = newSend();
    fake.answer = answerWith(["Private"]);
    await readBody(await send(other, sendId, 1));
    fake.answer = answerWith(["Mine"]);
    expect(await readBody(await send(mine, sendId, 1))).toEqual({ text: "Mine" });
  });

  it.each([
    ["an id alone", { sendId: "a".repeat(32) }],
    ["an attempt alone", { attempt: 1 }],
    ["an id that is not 32 lowercase hexadecimal characters", { sendId: "A".repeat(32), attempt: 1 }],
    ["an id with a line break at the end", { sendId: `${"a".repeat(32)}\n`, attempt: 1 }],
    ["attempt 0", { sendId: "a".repeat(32), attempt: 0 }],
    ["an attempt that is not a whole number", { sendId: "a".repeat(32), attempt: 1.5 }],
    ["an attempt the column cannot hold", { sendId: "a".repeat(32), attempt: 2 ** 31 }],
    ["an attempt as text", { sendId: "a".repeat(32), attempt: "1" }],
    ["nulls", { sendId: null, attempt: null }],
  ])("refuses %s with 400 invalid before touching the database", async (_, extra) => {
    const response = await turnPost(widgetRequest("POST", "turn", { origin: ORIGIN, ip: freshIp(), token: "not-a-token", body: { text: "Hi", language: "en", ...extra } }));
    expect(await refusal(response)).toEqual([400, { error: { code: "invalid" } }]);
  });
});

describe("a send that has its whole answer", () => {
  it("gets it again with its ref, whatever the attempt, and nothing is generated, stored or counted", async () => {
    const c = await open();
    const sendId = newSend();
    const first = await send(c, sendId, 1);
    await readBody(first);
    const [before, requests] = [await messages(c), fake.requests.length];
    for (const attempt of [1, 2, 7]) {
      const again = await send(c, sendId, attempt);
      expect([again.status, again.headers.get("content-type"), refOf(again)]).toEqual([200, "text/plain; charset=utf-8", refOf(first)]);
      expect(await readBody(again)).toEqual({ text: "ok" });
    }
    expect(fake.requests).toHaveLength(requests);
    expect(await messages(c)).toEqual(before);
  });

  it("gets it with the bot paused or at its spend cap, and after the 20 turns of a session", async () => {
    const c = await open();
    const sendId = newSend();
    for (let turn = 1; turn < 20; turn++) await readBody(await send(c, newSend(), 1, `Question ${turn}`));
    await readBody(await send(c, sendId, 1));
    expect((await send(c, newSend(), 1, "One too many")).status).toBe(429);
    expect(await readBody(await send(c, sendId, 1))).toEqual({ text: "ok" });

    await setAdminStatus(admin, c.botId, "paused");
    expect(await readBody(await send(c, sendId, 1))).toEqual({ text: "ok" });
    await setAdminStatus(admin, c.botId, "active");
    await setBotSpendCap(admin, { clientId: c.clientId, botId: c.botId, monthlyUsd: "0.01" });
    await db.execute(sql`update mdl_calls set cost_usd = 1 where bot_id = ${c.botId}`);
    expect(await readBody(await send(c, sendId, 1))).toEqual({ text: "ok" });
  });

  it("has the model's U+001E removed when the epilogue is asked for, as the original, and never an epilogue", async () => {
    const c = await open();
    const sendId = newSend();
    fake.answer = answerWith(["Fi\u001Ene"]);
    expect(await readBody(await send(c, sendId, 1, "Question", { epilogue: true }))).toEqual({ text: "Fine" });
    expect(await readBody(await send(c, sendId, 1, "Question", { epilogue: true }))).toEqual({ text: "Fine" });
    expect(await readBody(await send(c, sendId, 1))).toEqual({ text: "Fi\u001Ene" });
  });

  it("refuses another text under the same id, and takes the same one with other spaces around", async () => {
    const c = await open();
    const sendId = newSend();
    await readBody(await send(c, sendId, 1));
    expect(await refusal(await send(c, sendId, 2, "Something else"))).toEqual([400, { error: { code: "invalid" } }]);
    expect((await send(c, sendId, 1, " Question\n")).status).toBe(200);
  });
});

describe("a send while a turn runs", () => {
  it("is in progress, for this send or another, with Retry-After 2; a request without a send still gets its 429", async () => {
    const c = await open();
    const done = newSend();
    await readBody(await send(c, done, 1, "Before"));
    const sendId = newSend();
    const slow = hang("Wait");
    fake.answer = slow.answer;
    const running = await send(c, sendId, 1);
    const requests = fake.requests.length;
    for (const response of [await send(c, sendId, 1), await send(c, sendId, 2), await send(c, newSend(), 1, "Another"), await send(c, done, 1, "Before")]) {
      expect(response.headers.get("retry-after")).toBe("2");
      expect(await refusal(response)).toEqual([409, { error: { code: "in_progress" } }]);
    }
    const old = await post(c, { text: "Another" });
    expect([old.status, old.headers.get("retry-after")]).toEqual([429, "2"]);
    expect(fake.requests).toHaveLength(requests);
    slow.release();
    expect(await readBody(running)).toEqual({ text: "Wait" });
    expect(await readBody(await send(c, sendId, 1))).toEqual({ text: "Wait" });
    expect(await messages(c)).toHaveLength(4);
  });

  it("waits 2 seconds, not the counter's minutes, when it repeats the 20th turn, and is not told the bot is at a cap its own turn fills", async () => {
    const c = await open();
    for (let turn = 1; turn < 20; turn++) await readBody(await send(c, newSend(), 1, `Question ${turn}`));
    await setBotSpendCap(admin, { clientId: c.clientId, botId: c.botId, monthlyUsd: "1" });
    // One turn of 0.40 USD fits under the hourly ceiling of 0.50; two do not.
    await db.execute(sql`update mdl_calls set cost_usd = 0.4, at = now() - interval '2 hours' where turn_id = (select turn_id from mdl_calls where bot_id = ${c.botId} limit 1)`);
    await db.execute(sql`delete from mdl_calls where bot_id = ${c.botId} and cost_usd <> 0.4`);
    const sendId = newSend();
    const slow = hang("Wait");
    fake.answer = slow.answer;
    const running = await send(c, sendId, 1);
    expect(running.status).toBe(200);
    // The cap has no room for another turn while this one runs.
    expect(await refusal(await send(await visit(c), newSend(), 1))).toMatchObject([409, { error: { code: "not_active" }, status: { state: "limit_reached" } }]);
    const again = await send(c, sendId, 1);
    expect(again.headers.get("retry-after")).toBe("2");
    expect(await refusal(again)).toEqual([409, { error: { code: "in_progress" } }]);
    // The turn starts right after the first look: its question has no answer yet, and it has taken the cap's room.
    for (const id of [sendId, newSend()]) {
      looks.missed = 1;
      expect(await refusal(await send(c, id, 1))).toEqual([409, { error: { code: "in_progress" } }]);
      expect(looks.missed).toBe(0);
    }
    slow.release();
    await readBody(running);
  });

  it("generates once when the browser sends the same first request several times at once", async () => {
    const c = await open();
    const sendId = newSend();
    const slow = hang("Once");
    fake.answer = slow.answer;
    const requests = fake.requests.length;
    const all = Promise.all(Array.from({ length: 5 }, () => send(c, sendId, 1)));
    await slow.started;
    const responses = await all;
    expect(responses.map(({ status }) => status).toSorted()).toEqual([200, 409, 409, 409, 409]);
    for (const response of responses.filter(({ status }) => status === 409)) expect(await response.json()).toEqual({ error: { code: "in_progress" } });
    slow.release();
    await readBody(responses.find(({ status }) => status === 200)!);
    expect(fake.requests).toHaveLength(requests + 1);
    expect(await messages(c)).toEqual([
      ["user", "Question", true, 1],
      ["assistant", "Once", true, null],
    ]);
  });
});

describe("a send without a whole answer", () => {
  it("needs a retry when its attempt was accepted: it gets the partial answer and its ref, or neither when there is no text", async () => {
    const c = await open();
    const { sendId, ref } = await cutSend(c);
    const requests = fake.requests.length;
    const response = await send(c, sendId, 1);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(await refusal(response)).toEqual([409, { error: { code: "retry_required" }, attempt: 1, answer: { text: "Half", ref } }]);

    const silent = await open();
    const failed = newSend();
    fake.answer = refuse;
    expect((await quietly(() => send(silent, failed, 2))).status).toBe(500);
    for (const attempt of [1, 2]) expect(await refusal(await send(silent, failed, attempt))).toEqual([409, { error: { code: "retry_required" }, attempt: 2 }]);
    expect(fake.requests).toHaveLength(requests + 1);
  });

  it("gives another answer to a higher attempt: the question stays once, the model does not read the partial and the new answer replaces it", async () => {
    const c = await open();
    const { sendId, ref } = await cutSend(c);
    await setBotFeedbackEnabled(admin, c.botId, true);
    const rate = (value: string | null) => feedbackPost(widgetRequest("POST", "feedback", { origin: ORIGIN, ip: freshIp(), token: c.token, body: { ref: value, value: "negative" } }));
    expect((await rate(ref)).status).toBe(200);

    const retried = await send(c, sendId, 2);
    expect(await readBody(retried)).toEqual({ text: "Whole" });
    expect(modelRead()).toEqual([["user", "Question"]]);
    expect(await messages(c)).toEqual([
      ["user", "Question", true, 2],
      ["assistant", "Whole", true, null],
    ]);
    const answer = (await history(c))[1];
    expect(answer).toMatchObject({ sendId, ref: refOf(retried) });
    expect(answer).not.toHaveProperty("feedback");
    expect(refOf(retried)).not.toBe(ref);
    expect((await rate(ref)).status).toBe(404);
    expect((await rate(refOf(retried))).status).toBe(200);
  });

  it("replaces a partial answer with another partial one, and asks for the next attempt", async () => {
    const c = await open();
    const { sendId } = await cutSend(c);
    fake.answer = cut("Half again");
    await readBody(await send(c, sendId, 2));
    expect(await refusal(await send(c, sendId, 2))).toMatchObject([409, { error: { code: "retry_required" }, attempt: 2, answer: { text: "Half again" } }]);
    expect(await messages(c)).toHaveLength(2);
  });

  it("applies the bot's window after leaving the partial out", async () => {
    const c = await open();
    await readBody(await send(c, newSend(), 1, "Before"));
    const { sendId } = await cutSend(c);
    await updateAgentConfig(admin, c.botId, { historyMessages: 3 });
    await readBody(await send(c, sendId, 2));
    expect(modelRead()).toEqual([
      ["user", "Before"],
      ["assistant", "ok"],
      ["user", "Question"],
    ]);
  });

  it("is superseded once the visitor asked something else, whatever the attempt", async () => {
    const c = await open();
    const { sendId } = await cutSend(c);
    await readBody(await send(c, newSend(), 1, "Another"));
    const requests = fake.requests.length;
    for (const attempt of [1, 2]) expect(await refusal(await send(c, sendId, attempt))).toEqual([409, { error: { code: "superseded" } }]);
    expect(fake.requests).toHaveLength(requests);
  });

  it("generates once when two tabs retry at the same time", async () => {
    const c = await open();
    const { sendId } = await cutSend(c);
    const slow = hang("Whole");
    fake.answer = slow.answer;
    const requests = fake.requests.length;
    const both = Promise.all([send(c, sendId, 2), send(c, sendId, 2)]);
    await slow.started;
    const responses = await both;
    expect(responses.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    expect(await responses.find(({ status }) => status === 409)!.json()).toEqual({ error: { code: "in_progress" } });
    slow.release();
    await readBody(responses.find(({ status }) => status === 200)!);
    expect(await readBody(await send(c, sendId, 2))).toEqual({ text: "Whole" });
    expect(fake.requests).toHaveLength(requests + 1);
  });

  it("does not use up an attempt that a limit or the bot's status refused", async () => {
    const c = await open();
    for (let turn = 1; turn < 20; turn++) await readBody(await send(c, newSend(), 1, `Question ${turn}`));
    const { sendId } = await cutSend(c);
    const limited = await send(c, sendId, 2);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(2);
    expect(await refusal(await send(c, sendId, 2, "Question"))).toEqual([429, { error: { code: "rate_limited" } }]);
    expect((await messages(c)).at(-2)).toEqual(["user", "Question", true, 1]);

    const paused = await open();
    const other = await cutSend(paused);
    await setAdminStatus(admin, paused.botId, "paused");
    expect(await refusal(await send(paused, other.sendId, 2))).toMatchObject([409, { error: { code: "not_active" }, status: { state: "paused" } }]);
    await setAdminStatus(admin, paused.botId, "active");
    expect(await readBody(await send(paused, other.sendId, 2))).toEqual({ text: "Whole" });
  });

  it("gives the stored answer, and generates nothing, when it was completed between the first look and the lock", async () => {
    const c = await open();
    const { sendId } = await cutSend(c);
    const requests = fake.requests.length;
    let running!: Promise<Response>;
    await db.transaction(async (tx) => {
      // The reservation of the spend cap reads this table: the request has seen the send by then, and has no lock yet.
      await tx.execute(sql`lock table mdl_client_accounts in access exclusive mode`);
      running = send(c, sendId, 2);
      await vi.waitFor(async () => expect(await rows(sql`select 1 from pg_locks where relation = 'mdl_client_accounts'::regclass and not granted`)).toHaveLength(1));
      await tx.execute(sql`update cnv_messages set text = 'From the other tab', complete = true where conversation_id = ${c.id} and role = 'assistant'`);
    });
    expect(await readBody(await running)).toEqual({ text: "From the other tab" });
    expect(fake.requests).toHaveLength(requests);
    // The lock was given back.
    expect((await send(c, newSend(), 1, "Next")).status).toBe(200);
  });

  it("keeps the attempt used when the answer was paid for and could not be stored", async () => {
    const c = await open();
    const sendId = newSend();
    const slow = hang("Whole");
    fake.answer = slow.answer;
    const response = await send(c, sendId, 1);
    await quietly(async () => {
      await db.execute(sql`alter table cnv_messages rename to cnv_messages_off`);
      try {
        slow.release();
        await readBody(response);
      } finally {
        await db.execute(sql`alter table cnv_messages_off rename to cnv_messages`);
      }
    });
    const requests = fake.requests.length;
    expect(await refusal(await send(c, sendId, 1))).toEqual([409, { error: { code: "retry_required" }, attempt: 1 }]);
    expect(fake.requests).toHaveLength(requests);
    fake.answer = answerWith(["Whole"]);
    expect(await readBody(await send(c, sendId, 2))).toEqual({ text: "Whole" });
    expect(await messages(c)).toHaveLength(2);
  });
});

describe("a retry and what the cut answer did", () => {
  it("runs a webhook once for the attempt, also when it ends with no text after a partial answer and its request is repeated", async () => {
    let received = 0;
    const hook = createServer((_, res) => {
      received += 1;
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
    await new Promise<void>((resolve) => hook.listen(0, "127.0.0.1", resolve));
    await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
    try {
      const c = await open();
      await upsertHttpTool(admin, c.botId, {
        name: "book_visit",
        description: "Books a visit",
        url: `http://127.0.0.1:${(hook.address() as AddressInfo).port}/hook`,
        method: "POST",
        headers: [],
        inputSchema: JSON.stringify({ type: "object", properties: { day: { type: "string" } }, required: ["day"] }),
        contextFields: {},
        personalData: false,
        recordFields: [],
        enabled: true,
      });
      const { sendId, ref } = await cutSend(c);
      fake.answer = inOrder([answerWithToolCalls([{ id: "call_1", name: "book_visit", args: { day: "Monday" } }]), answerWith([])]);
      expect((await quietly(() => send(c, sendId, 2))).status).toBe(500);
      expect(received).toBe(1);

      const requests = fake.requests.length;
      expect(await refusal(await send(c, sendId, 2))).toEqual([409, { error: { code: "retry_required" }, attempt: 2, answer: { text: "Half", ref } }]);
      expect([received, fake.requests.length]).toEqual([1, requests]);
    } finally {
      await updateSettings(admin, { internalHosts: null });
      hook.closeAllConnections();
      await new Promise((resolve) => hook.close(resolve));
    }
  });

  it("shows the personal-data notice again when the answer that carried it is replaced", async () => {
    const c = await open();
    await defineForm(admin, c.botId, { enabled: true, fields: [{ key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true }] });
    const noticeAt = async () => (await rows<{ at: string | null }>(sql`select contact_notice_at as at from cnv_conversations where id = ${c.id}`))[0]!.at;
    const save = answerWithToolCalls([{ id: "s1", name: "save_contact", args: { fields: { email: "ana@example.com" } } }]);
    const sendId = newSend();
    fake.answer = inOrder([save, cut("Half")]);
    const first = (await readBody(await send(c, sendId, 1))).text;
    const notice = first.replace("Half", "").trim();
    expect(notice).not.toBe("");
    const shown = await noticeAt();
    expect(shown).not.toBeNull();

    // An attempt that says nothing new leaves the notice to be shown again.
    fake.answer = refuse;
    await quietly(() => send(c, sendId, 2));
    expect(await noticeAt()).toBeNull();

    fake.answer = inOrder([save, answerWith(["Whole"])]);
    expect((await readBody(await send(c, sendId, 3))).text).toContain(notice);
    expect(await noticeAt()).not.toBeNull();
    expect(await noticeAt()).not.toBe(shown);
  });
});
