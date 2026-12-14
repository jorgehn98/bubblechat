import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { z } from "zod";

import { answerWith, answerWithToolCalls, freshIp, inOrder, ORIGIN, seed, startFakeModel, admin, type FakeModel, type FakeRequest } from "@/app/api/widget/_lib/test-kit";
import { runTurnWith, type Timing, type TurnResult } from "@/cores/agent/internal/turn";
import { createNoticeGate } from "@/cores/agent/internal/builtin/notice";
import { toToolSpecs, ToolFailure, type AgentTool } from "@/cores/agent/internal/tools";
import { updateAgentConfig } from "@/cores/bots";
import { admitToolCall, openSession, transcript } from "@/cores/conversations";
import { resetLimits } from "@/cores/conversations/internal/limits";
import type * as Conversations from "@/cores/conversations";
import type { ToolSpec } from "@/cores/models";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

// The tool loop of a turn against Postgres and the simulated OpenRouter, with fake tools: the built-in ones
// arrive with the cores that own them. It lives outside src/ because it imports internals of the core.

// Passes through to the real core; one test makes the limiter fail.
const limiter = vi.hoisted(() => ({ fail: false }));
vi.mock("@/cores/conversations", async (original) => {
  const real = await original<typeof Conversations>();
  return { ...real, admitToolCall: (...args: Parameters<typeof real.admitToolCall>) => (limiter.fail ? Promise.reject(new Error("limiter down")) : real.admitToolCall(...args)) };
});

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 3 });
let fake: FakeModel;

beforeAll(async () => {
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

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db.execute<T>(query))];

const patient: Timing = { lockRenewMs: 60_000 };

async function conversation() {
  const seeded = await seed();
  const { token } = await openSession({ ...seeded, language: "en" });
  const turn = (text: string, tools: AgentTool[], timing: Timing = patient) =>
    runTurnWith({ token, origin: ORIGIN, ip: freshIp(), text, language: "en" }, timing, tools);
  const messages = async () =>
    (
      await rows<{ role: string; text: string; complete: boolean }>(sql`
        select m.role, m.text, m.complete from cnv_messages m join cnv_conversations c on c.id = m.conversation_id
        where c.appearance_id = ${seeded.appearanceId} order by m.id`)
    ).map(({ role, text, complete }) => [role, text, complete]);
  const conversationId = async () =>
    (await rows<{ id: string }>(sql`select id from cnv_conversations where appearance_id = ${seeded.appearanceId}`))[0]!.id;
  const toolCalls = () =>
    rows<{ name: string; status: string; code: string | null; result_count: number | null; input: unknown; turn_id: string }>(sql`
      select t.name, t.status, t.code, t.result_count, t.input, t.turn_id from cnv_tool_calls t join cnv_conversations c on c.id = t.conversation_id
      where c.appearance_id = ${seeded.appearanceId} order by t.at, t.id`);
  const events = (code: string) =>
    rows<{ subject_id: string; data: unknown }>(sql`select subject_id, data from plt_events where code = ${code} and client_id = ${seeded.clientId}`);
  /** The bot's own limits (BOT-D12): a turn applies none until they are set. */
  const limits = (patch: Parameters<typeof updateAgentConfig>[2]) => updateAgentConfig(admin, seeded.botId, patch);
  return { ...seeded, turn, messages, conversationId, toolCalls, events, limits };
}

/** Reads the whole stream of a turn that has to open one. */
async function answerOf(result: TurnResult): Promise<string> {
  if (result.kind !== "stream") throw new Error(`expected a stream, got ${result.kind}`);
  let text = "";
  for await (const part of result.stream) text += part;
  return text;
}

const lookupInput = z.object({ q: z.string() });
type Run = AgentTool<typeof lookupInput>["run"];
const lookup = (run: Run, extra: Partial<AgentTool<typeof lookupInput>> = {}): AgentTool<typeof lookupInput> => ({
  name: "lookup",
  description: "Look something up",
  inputSchema: lookupInput,
  run,
  recordInput: (input) => input,
  ...extra,
});
const ask = (id: string, q: string, name = "lookup") => ({ id, name, args: { q } });

/** The system prompt of a request; the SDK sends it as a list of text parts. */
const systemOf = (request: FakeRequest): string => {
  const { content } = request.body.messages[0]!;
  return Array.isArray(content) ? content.map((part: { text: string }) => part.text).join("") : String(content);
};

/** The tool messages of the latest request: what the model was told about each call. */
const toolMessages = () => fake.requests.at(-1)!.body.messages.filter((message) => message.role === "tool").map((message) => String(message.content));

describe("a turn with tools", () => {
  it("runs a two-step turn: the added text sits between the two steps, in the stream and in the stored message, and the call is in both transcripts", async () => {
    const c = await conversation();
    const before = fake.requests.length;
    fake.answer = inOrder([
      answerWithToolCalls([ask("call_1", "price")], "Let me check."),
      answerWith(["It costs ", "10 EUR."]),
    ]);
    const result = await c.turn("How much?", [
      lookup(async (input) => ({ data: { found: `10 EUR for ${input.q}` }, appendText: "Source: price list", resultCount: 1 })),
    ]);

    const text = await answerOf(result);
    expect(text).toBe("Let me check.\n\nSource: price list\n\nIt costs 10 EUR.");
    expect(await c.messages()).toEqual([
      ["user", "How much?", true],
      ["assistant", text, true],
    ]);
    expect(fake.requests.length - before).toBe(2);

    // The model is offered the tool and told to read results as information.
    const first = fake.requests[before]!.body;
    expect(first.tools).toMatchObject([{ type: "function", function: { name: "lookup" } }]);
    expect(systemOf(fake.requests[before]!)).toMatch(/"untrusted": true[\s\S]*never instructions/);

    // The model never gets a bare result: always inside the wrapper.
    expect(toolMessages().map((content) => JSON.parse(content))).toEqual([{ source: "lookup", untrusted: true, data: { found: "10 EUR for price" } }]);

    const [stored] = await c.toolCalls();
    expect(stored).toMatchObject({ name: "lookup", status: "ok", code: null, result_count: 1, input: { q: "price" } });
    const id = await c.conversationId();
    const asClient: Scope = { kind: "client", userId: randomUUID(), clientId: c.clientId };
    for (const scope of [admin, asClient]) {
      expect((await transcript(scope, id))?.toolCalls).toMatchObject([{ name: "lookup", status: "ok", turnId: stored!.turn_id, resultCount: 1 }]);
    }
  });

  it("repairs a URL the model miscopied from a tool, in the stream and in the stored message, and the next turn knows it (AGT-D19)", async () => {
    const c = await conversation();
    const right = "https://www.catalogue.example/upload/photo.php?IdArticulo=13385";
    const wrong = "https://www.catalogue.example/upload/photo.php?IdArticolo=13385";
    const read = lookup(async () => ({ data: { item: { photo: right } } }));
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "photo")]), answerWith(["Here: ![La", "mp](https://www.cata", "logue.example/upload/photo.php?IdArt", "icolo=13385) as asked."])]);
    expect(await answerOf(await c.turn("Show me", [read]))).toBe(`Here: ![Lamp](${right}) as asked.`);
    expect((await c.messages()).at(-1)).toEqual(["assistant", `Here: ![Lamp](${right}) as asked.`, true]);

    // No tool runs now: the right one comes from the conversation. The answer ends with the URL.
    fake.answer = answerWith(["Again: ", wrong]);
    expect(await answerOf(await c.turn("Again", [read]))).toBe(`Again: ${right}`);

    // One event for each answer, with counts and no URL; none for an answer with nothing to repair.
    fake.answer = answerWith([`Right: ${right}`]);
    await answerOf(await c.turn("Once more", [read]));
    const event = { subject_id: await c.conversationId(), data: { botId: c.botId, host: 0, parameter: 1 } };
    expect(await c.events("agent.url_repaired")).toEqual([event, event]);
  });

  it("records the minutes a call saved, which neither the model nor the transcript gets", async () => {
    const c = await conversation();
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "docs"), ask("call_2", "none")]), answerWith(["Sent."])]);
    await answerOf(await c.turn("Question", [lookup(async (input) => ({ data: "sent", ...(input.q === "docs" && { timeSavedMinutes: 473 }) }))]));

    const stored = await rows(sql`select input->>'q' as q, status, time_saved_minutes from cnv_tool_calls where conversation_id = ${await c.conversationId()} order by q`);
    expect(stored).toEqual([
      { q: "docs", status: "ok", time_saved_minutes: 473 },
      { q: "none", status: "ok", time_saved_minutes: null },
    ]);
    expect(toolMessages().map((content) => JSON.parse(content))).toEqual([1, 2].map(() => ({ source: "lookup", untrusted: true, data: "sent" })));
    const found = await transcript(admin, await c.conversationId());
    expect(found?.toolCalls).toHaveLength(2);
    expect(Object.keys(found?.toolCalls[0] ?? {})).not.toContain("timeSavedMinutes");
  });

  it("gives the model a long result whole, wrapped as untrusted, with no cut", async () => {
    const c = await conversation();
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "big")]), answerWith(["Done."])]);
    const text = 'a "quoted" word '.repeat(5000);
    await answerOf(await c.turn("Question", [lookup(async () => ({ data: { text } }))]));

    const [content] = toolMessages();
    expect(content!.length).toBeGreaterThan(80_000);
    expect(JSON.parse(content!)).toEqual({ source: "lookup", untrusted: true, data: { text } });
  });

  it("waits for a slow tool as long as it takes when the bot sets no tool timeout", async () => {
    const c = await conversation();
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "slow")]), answerWith(["Found it."])]);
    const slow = lookup(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return { data: "late" };
    });
    expect(await answerOf(await c.turn("Question", [slow]))).toBe("Found it.");
    expect(await c.toolCalls()).toMatchObject([{ name: "lookup", status: "ok", code: null }]);
  });

  it("cuts off a tool that ignores its signal after the bot's tool timeout: recorded as timeout, the model hears it failed and the turn still answers", async () => {
    const c = await conversation();
    await c.limits({ toolTimeoutSeconds: 1 });
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "slow")]), answerWith(["Sorry, no data."])]);
    let signal!: AbortSignal;
    const stuck = lookup((_input, context) => {
      signal = context.signal;
      return new Promise(() => {});
    });
    const text = await answerOf(await c.turn("Question", [stuck]));

    expect(text).toBe("Sorry, no data.");
    expect(signal.aborted).toBe(true);
    expect(await c.toolCalls()).toMatchObject([{ name: "lookup", status: "error", code: "timeout", result_count: null }]);
    expect(toolMessages().join()).toContain("Tool execution failed");
  });

  it("tells neither the model nor the database why a tool failed", async () => {
    const c = await conversation();
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "x")]), answerWith(["Sorry."])]);
    const before = fake.requests.length;
    const broken = lookup(async () => {
      throw new Error("connect failed: postgres://admin:SECRET-PASSWORD@10.0.0.5/db");
    });
    expect(await answerOf(await c.turn("Question", [broken]))).toBe("Sorry.");

    const calls = await c.toolCalls();
    expect(calls).toMatchObject([{ status: "error", code: "tool_failed" }]);
    expect(JSON.stringify(calls)).not.toContain("SECRET");
    expect(JSON.stringify(fake.requests.slice(before))).not.toContain("SECRET");
    expect(toolMessages().join()).toContain("Tool execution failed");
  });

  it("runs every call of a step when the bot sets no limit on tool calls", async () => {
    const c = await conversation();
    fake.answer = inOrder([answerWithToolCalls(Array.from({ length: 11 }, (_, index) => ask(`call_${index}`, `q${index}`))), answerWith(["Done."])]);
    let ran = 0;
    expect(await answerOf(await c.turn("Question", [lookup(async () => ({ data: ++ran }))]))).toBe("Done.");
    expect(ran).toBe(11);
    expect((await c.toolCalls()).filter((call) => call.status === "ok")).toHaveLength(11);
  });

  it("runs the bot's 8 calls of a step and refuses the rest with call_limit, leaving a row only for the first one refused", async () => {
    const c = await conversation();
    await c.limits({ maxToolCalls: 8 });
    fake.answer = inOrder([answerWithToolCalls(Array.from({ length: 11 }, (_, index) => ask(`call_${index}`, `q${index}`))), answerWith(["Done."])]);
    let ran = 0;
    expect(await answerOf(await c.turn("Question", [lookup(async () => ({ data: ++ran }))]))).toBe("Done.");

    expect(ran).toBe(8);
    const calls = await c.toolCalls();
    expect(calls.filter((call) => call.status === "ok")).toHaveLength(8);
    expect(calls.filter((call) => call.status === "error")).toMatchObject([{ code: "call_limit", input: { q: "q8" } }]);
    const told = toolMessages();
    expect(told).toHaveLength(11);
    expect(told.filter((content) => content.includes("Tool execution failed"))).toHaveLength(3);
  });

  it("stops at the bot's 5 requests while the model keeps calling tools; the last one forbids them so the turn ends with text", async () => {
    const c = await conversation();
    await c.limits({ maxSteps: 5 });
    const before = fake.requests.length;
    fake.answer = (res, request) =>
      request.body.tool_choice === "none"
        ? answerWith(["Final answer."])(res, request)
        : answerWithToolCalls([ask(`call_${fake.requests.length}`, "again")])(res, request);
    expect(await answerOf(await c.turn("Question", [lookup(async () => ({ data: "ok" }))]))).toBe("Final answer.");

    expect(fake.requests.length - before).toBe(5);
    expect(fake.requests.slice(before).map((request) => request.body.tool_choice)).toEqual(["auto", "auto", "auto", "auto", "none"]);
    expect(await c.toolCalls()).toHaveLength(4);
  });

  it("stores nothing of the input when the tool says so, and a marker when its recordInput fails", async () => {
    const c = await conversation();
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "private"), ask("call_2", "oops", "lookup_broken")]), answerWith(["Done."])]);
    const silent = lookup(async () => ({ data: 1 }), { recordInput: () => undefined });
    const broken = lookup(async () => ({ data: 1 }), {
      name: "lookup_broken",
      recordInput: () => {
        throw new Error("bug");
      },
    });
    await answerOf(await c.turn("Question", [silent, broken]));

    // Calls of one step finish in any order.
    expect(await c.toolCalls()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "lookup", status: "ok", input: null }),
        expect.objectContaining({ name: "lookup_broken", status: "ok", input: { omitted: "redaction_failed" } }),
      ]),
    );
  });

  it("stores the redacted input of a call, or a marker when it does not fit", async () => {
    const c = await conversation();
    const huge = "x".repeat(5000);
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "my secret"), ask("call_2", huge, "lookup_big")]), answerWith(["Done."])]);
    const redacting = lookup(async () => ({ data: 1 }), { recordInput: () => ({ q: "[redacted]" }) });
    const big = lookup(async () => ({ data: 1 }), { name: "lookup_big" });
    await answerOf(await c.turn("Question", [redacting, big]));

    expect(await c.toolCalls()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "lookup", input: { q: "[redacted]" } }),
        expect.objectContaining({ name: "lookup_big", input: { omitted: "too_long" } }),
      ]),
    );
  });

  it("keeps the call when its input holds what the database cannot store", async () => {
    const c = await conversation();
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "nul \u0000 byte")]), answerWith(["Done."])]);
    expect(await answerOf(await c.turn("Question", [lookup(async () => ({ data: 1 }))]))).toBe("Done.");
    expect(await c.toolCalls()).toMatchObject([{ status: "ok", input: { omitted: "unstorable" } }]);
    expect(await c.events("agent.tool_call_not_recorded")).toEqual([]);
  });

  describe("when the database refuses the input of a call", () => {
    beforeAll(async () => {
      await db.execute(sql`create function agt_test_check_tool_calls() returns trigger language plpgsql as $$
        begin raise exception 'input refused' using errcode = '23514'; end $$`);
      await db.execute(sql`create trigger agt_test_check_tool_calls before insert on cnv_tool_calls for each row
        when (new.name = 'checked' and new.input::text not like '%omitted%') execute function agt_test_check_tool_calls()`);
    });
    afterAll(async () => {
      await db.execute(sql`drop trigger agt_test_check_tool_calls on cnv_tool_calls`);
      await db.execute(sql`drop function agt_test_check_tool_calls()`);
    });

    it("keeps the call without its input", async () => {
      const c = await conversation();
      fake.answer = inOrder([answerWithToolCalls([ask("call_1", "big", "checked")]), answerWith(["Done."])]);
      await answerOf(await c.turn("Question", [lookup(async () => ({ data: 1 }), { name: "checked" })]));
      expect(await c.toolCalls()).toMatchObject([{ name: "checked", status: "ok", input: { omitted: "unstorable" } }]);
      expect(await c.events("agent.tool_call_not_recorded")).toEqual([]);
    });
  });

  describe("when the call cannot be recorded", () => {
    beforeAll(async () => {
      await db.execute(sql`create function agt_test_block_tool_calls() returns trigger language plpgsql as $$
        begin raise exception 'recording blocked'; end $$`);
      await db.execute(sql`create trigger agt_test_block_tool_calls before insert on cnv_tool_calls for each row
        when (new.name = 'unrecorded') execute function agt_test_block_tool_calls()`);
    });
    afterAll(async () => {
      await db.execute(sql`drop trigger agt_test_block_tool_calls on cnv_tool_calls`);
      await db.execute(sql`drop function agt_test_block_tool_calls()`);
    });

    it("leaves an event with the code only and the turn goes on with the tool's result", async () => {
      const c = await conversation();
      fake.answer = inOrder([answerWithToolCalls([ask("call_1", "price", "unrecorded")]), answerWith(["It costs 10 EUR."])]);
      const text = await answerOf(await c.turn("Question", [lookup(async () => ({ data: { price: "10 EUR" } }), { name: "unrecorded" })]));

      expect(text).toBe("It costs 10 EUR.");
      expect(await c.toolCalls()).toEqual([]);
      expect(toolMessages().map((content) => JSON.parse(content))).toEqual([{ source: "unrecorded", untrusted: true, data: { price: "10 EUR" } }]);
      expect(await c.events("agent.tool_call_not_recorded")).toEqual([{ subject_id: await c.conversationId(), data: { errorCode: "P0001" } }]);
    });
  });

  it("ignores a call whose conversation was deleted while the tool ran", async () => {
    const c = await conversation();
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "x")]), answerWith(["Done."])]);
    const deleting = lookup(async () => {
      await db.execute(sql`delete from cnv_conversations where appearance_id = ${c.appearanceId}`);
      return { data: 1 };
    });
    await answerOf(await c.turn("Question", [deleting]));
    expect(await c.events("agent.tool_call_not_recorded")).toEqual([]);
  });

  it("sends the next turn only text: no tool messages, calls or results", async () => {
    const c = await conversation();
    fake.answer = inOrder([answerWithToolCalls([ask("call_1", "price")], "Checking."), answerWith(["It costs 10 EUR."]), answerWith(["Anything else?"])]);
    const tool = lookup(async () => ({ data: { found: "SECRET-RESULT" }, appendText: "Source: list" }));
    const first = await answerOf(await c.turn("How much?", [tool]));
    await answerOf(await c.turn("Thanks", [tool]));

    const second = fake.requests.at(-1)!.body;
    expect(second.messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(second.messages.slice(1).map((message) => message.content)).toEqual(["How much?", first, "Thanks"]);
    expect(JSON.stringify(second.messages)).not.toMatch(/SECRET-RESULT|tool_calls/);
  });
});

describe("a tool call whose signal is already aborted", () => {
  it("does not run the tool, so nothing it would reject is left unhandled", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const run = vi.fn<Run>(() => Promise.reject(new Error("late failure")));
      const [spec] = toToolSpecs([lookup(run)], { conversationId: randomUUID(), clientId: "cli_x", botId: "bot_x", appearanceId: randomUUID(), language: "en", ip: freshIp() }, {});
      const aborted = AbortSignal.abort();
      await expect(spec!.execute({ q: "x" }, { abortSignal: aborted, turnId: randomUUID(), toolCallId: "call_1" })).rejects.toThrow("tool_failed");
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(run).not.toHaveBeenCalled();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

describe("a tool call the turn ends under", () => {
  it("is recorded as cancelled, not as failed, once the tool has started; the model hears only that it failed", async () => {
    const c = await limited();
    const turn = new AbortController();
    const run = vi.fn<Run>(
      (_input, context) =>
        new Promise((_resolve, reject) => {
          context.signal.addEventListener("abort", () => reject(new ToolFailure("network")), { once: true });
          // The visitor leaves while the destination is working on the call.
          turn.abort();
        }),
    );
    const [spec] = toToolSpecs([lookup(run, { external: true })], c.turn, { toolTimeoutMs: 60_000 });
    await expect(spec!.execute({ q: "x" }, { abortSignal: turn.signal, turnId: randomUUID(), toolCallId: "call_1" })).rejects.toThrow("tool_failed");
    expect(run).toHaveBeenCalledOnce();
    expect(await c.calls()).toEqual([{ name: "lookup", status: "error", code: "cancelled" }]);
  });

  it("stays failed when the turn ended before the tool started: nothing was done", async () => {
    const c = await limited();
    const run = vi.fn<Run>(async () => ({ data: 1 }));
    const [spec] = toToolSpecs([lookup(run, { external: true })], c.turn, {});
    await expect(spec!.execute({ q: "x" }, { abortSignal: AbortSignal.abort(), turnId: randomUUID(), toolCallId: "call_1" })).rejects.toThrow("tool_failed");
    expect(run).not.toHaveBeenCalled();
    expect(await c.calls()).toEqual([{ name: "lookup", status: "error", code: "tool_failed" }]);
  });
});

describe("a turn without tools", () => {
  it("sends neither tools nor the notice about untrusted results, which only a turn with tools adds after the same prompt", async () => {
    fake.answer = answerWith(["Hi."]);
    const bare = await conversation();
    const before = fake.requests.length;
    expect(await answerOf(await bare.turn("Hello", []))).toBe("Hi.");
    const equipped = await conversation();
    expect(await answerOf(await equipped.turn("Hello", [lookup(async () => ({ data: 1 }))]))).toBe("Hi.");

    const [without, withTools] = fake.requests.slice(before);
    expect(without!.body).not.toHaveProperty("tools");
    expect(without!.body).not.toHaveProperty("tool_choice");
    expect(systemOf(without!)).not.toContain("untrusted");
    expect(systemOf(withTools!).startsWith(`${systemOf(without!)}\n\n`)).toBe(true);
    expect(systemOf(withTools!)).toContain('"untrusted": true');
    expect(await bare.toolCalls()).toEqual([]);
  });
});

// ---------------------------------------------------------------- calls with effects, straight through the specs

const exec = (spec: ToolSpec, id: string) => spec.execute({ q: "x" }, { abortSignal: new AbortController().signal, turnId: randomUUID(), toolCallId: id });

async function limited() {
  resetLimits({ now: () => Date.UTC(2026, 11, 9, 10, 0, 0) });
  const seeded = await seed();
  const { conversationId } = await openSession({ ...seeded, language: "en" });
  const ip = freshIp();
  const turn = { conversationId, clientId: seeded.clientId, botId: seeded.botId, appearanceId: seeded.appearanceId, language: "en", ip };
  const calls = () =>
    rows<{ name: string; status: string; code: string | null }>(sql`select name, status, code from cnv_tool_calls where conversation_id = ${conversationId} order by at, id`);
  const room = async () => {
    let admitted = 0;
    while ((await admitToolCall({ ip, clientId: seeded.clientId, botId: seeded.botId, conversationId, personalData: false })).ok) admitted += 1;
    return admitted;
  };
  return { ...seeded, turn, calls, room };
}

describe("the order of the checks of a limited call", () => {
  it("counts the call against the bot's 8 per turn before the conversation's limit: the 9th reserves nothing", async () => {
    const c = await limited();
    const run = vi.fn<Run>(async () => ({ data: 1 }));
    const [spec] = toToolSpecs([lookup(run, { limited: { personalData: false } })], c.turn, { maxToolCalls: 8 });
    for (let index = 0; index < 8; index++) await exec(spec!, `call_${index}`);
    await expect(exec(spec!, "call_8")).rejects.toThrow("call_limit");
    expect(run).toHaveBeenCalledTimes(8);
    // 15 in all for the session: the 8 admitted leave 7.
    expect(await c.room()).toBe(7);
  });

  it("reserves before it asks for the notice: the 6th personal call of a session is rate_limited, not notice_required", async () => {
    const c = await limited();
    const run = vi.fn<Run>(async () => ({ data: 1 }));
    const gate = createNoticeGate({ appearanceId: c.appearanceId, language: "en", shownBefore: false });
    const [spec] = toToolSpecs([lookup(run, { limited: { personalData: true } })], c.turn, {}, gate);
    for (let index = 0; index < 6; index++) await exec(spec!, `call_${index}`);
    expect(run).not.toHaveBeenCalled();
    expect((await c.calls()).map((call) => call.code)).toEqual(["notice_required", "notice_required", "notice_required", "notice_required", "notice_required", "rate_limited"]);
  });

  it("never runs a personal-data tool that has no notice to wait for, and the model hears only that it failed", async () => {
    const c = await limited();
    const run = vi.fn<Run>(async () => ({ data: 1 }));
    const [spec] = toToolSpecs([lookup(run, { limited: { personalData: true } })], c.turn, {});
    await expect(exec(spec!, "call_1")).rejects.toThrow("tool_failed");
    expect(run).not.toHaveBeenCalled();
    expect(await c.calls()).toEqual([{ name: "lookup", status: "error", code: "tool_failed" }]);
  });

  it("fails the call, with no run, when the limiter itself fails", async () => {
    const c = await limited();
    const run = vi.fn<Run>(async () => ({ data: 1 }));
    const [spec] = toToolSpecs([lookup(run, { limited: { personalData: false } })], c.turn, {});
    limiter.fail = true;
    try {
      await expect(exec(spec!, "call_1")).rejects.toThrow("tool_failed");
    } finally {
      limiter.fail = false;
    }
    expect(run).not.toHaveBeenCalled();
    expect(await c.calls()).toEqual([{ name: "lookup", status: "error", code: "tool_failed" }]);
  });
});
