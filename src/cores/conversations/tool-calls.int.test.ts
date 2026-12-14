import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations, safeErrorCode } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { InvalidRecordError } from "@/platform/events/codes";

import {
  appendVisitorMessage,
  ConversationsStoreError,
  deleteConversation,
  openSession,
  recordToolCall,
  transcript,
} from "./index";
import { cnvConversations, cnvToolCalls } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

async function newClient(): Promise<string> {
  const id = randomUUID();
  await db.execute(sql`insert into cli_clients (id, name) values (${id}, ${`tools-${id}`})`);
  return id;
}

/** A conversation with one visitor message, so the panel can read it. */
async function conversation(clientId: string): Promise<string> {
  const { conversationId } = await openSession({ clientId, botId: "bot_tools", appearanceId: "app_tools", language: "es" }, db);
  await appendVisitorMessage({ conversationId, text: "hola" }, db);
  return conversationId;
}

const call = (conversationId: string, extra: Record<string, unknown> = {}) => ({
  conversationId,
  turnId: randomUUID(),
  name: "search_knowledge",
  status: "ok" as const,
  durationMs: 12,
  ...extra,
});

const countOf = async (conversationId: string) =>
  (await db.select({ n: sql<number>`count(*)::int` }).from(cnvToolCalls).where(eq(cnvToolCalls.conversationId, conversationId)))[0]?.n;

describe("recordToolCall", () => {
  it("stores ok and error calls and the transcript returns them in order, without touching last_message_at", async () => {
    const clientId = await newClient();
    const id = await conversation(clientId);
    const [before] = await db.select({ at: cnvConversations.lastMessageAt }).from(cnvConversations).where(eq(cnvConversations.id, id));
    const turnId = randomUUID();
    await recordToolCall(call(id, { turnId, input: { query: "horario", limit: 3 }, resultCount: 2, durationMs: 1234 }), db);
    await recordToolCall(call(id, { turnId, name: "get_item", status: "error", code: "tool.timeout", input: "ref-1" }), db);
    await recordToolCall(call(id, { turnId, name: "begin_contact", resultCount: 0, input: null }), db);

    const found = await transcript(asClient(clientId), id);
    expect(found?.toolCallCount).toBe(3);
    expect(found?.toolCalls).toMatchObject([
      { turnId, name: "search_knowledge", status: "ok", code: null, durationMs: 1234, input: { query: "horario", limit: 3 }, resultCount: 2 },
      { turnId, name: "get_item", status: "error", code: "tool.timeout", durationMs: 12, input: "ref-1", resultCount: null },
      { turnId, name: "begin_contact", status: "ok", code: null, input: null, resultCount: 0 },
    ]);
    expect(found?.toolCalls[0]?.at).toBeInstanceOf(Date);
    const [after] = await db.select({ at: cnvConversations.lastMessageAt }).from(cnvConversations).where(eq(cnvConversations.id, id));
    expect(after?.at).toEqual(before?.at);
  });

  it.each([
    ["a name with capitals", { name: "Search" }],
    ["a name that starts with a digit", { name: "1search" }],
    ["a name over 64 characters", { name: `a${"b".repeat(64)}` }],
    ["an unsafe code", { status: "error", code: "Has Spaces!" }],
    ["an error without code", { status: "error" }],
    ["an ok with a code", { code: "tool.timeout" }],
    ["a negative duration", { durationMs: -1 }],
    ["a fractional duration", { durationMs: 1.5 }],
    ["a duration over int4", { durationMs: 2 ** 31 }],
    ["a negative result count", { resultCount: -1 }],
    ["more than a working day of saved time", { timeSavedMinutes: 481 }],
    ["saved time on a call that failed", { status: "error", code: "timeout", timeSavedMinutes: 5 }],
    ["an input over 4000 characters of JSON", { input: { text: "x".repeat(4000) } }],
    ["an input with U+0000", { input: { text: "a\u0000b" } }],
    ["an input with a lone surrogate", { input: ["\ud800"] }],
    ["an input JSON cannot hold", { input: { n: 1n } }],
    ["an unknown field", { output: "the tool's answer" }],
    ["a turn id that is not a uuid", { turnId: "turn-1" }],
  ])("rejects %s and stores nothing", async (_label, extra) => {
    const id = await conversation(await newClient());
    await expect(recordToolCall(call(id, extra), db)).rejects.toBeInstanceOf(InvalidRecordError);
    expect(await countOf(id)).toBe(0);
  });

  it("accepts an input of exactly 4000 characters and text that merely looks like an escape", async () => {
    const id = await conversation(await newClient());
    const exact = { text: "é".repeat(4000 - '{"text":""}'.length) };
    expect(JSON.stringify(exact)).toHaveLength(4000);
    await recordToolCall(call(id, { input: exact }), db);
    // The text \u0000 written out (a backslash and "u0000"), not the character.
    await recordToolCall(call(id, { input: { text: String.raw`\u0000` } }), db);
    const found = await transcript(admin, id);
    expect(found?.toolCalls.map((c) => c.input)).toEqual([exact, { text: String.raw`\u0000` }]);
  });

  it("fails with ConversationsStoreError 23503 when the conversation does not exist", async () => {
    const error = await recordToolCall(call(randomUUID()), db).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConversationsStoreError);
    expect((error as ConversationsStoreError).code).toBe("23503");
  });

  it("is also guarded by the database: an error without code and an oversized input are refused", async () => {
    const id = await conversation(await newClient());
    const insert = (values: Partial<typeof cnvToolCalls.$inferInsert>) =>
      db
        .insert(cnvToolCalls)
        .values({ conversationId: id, turnId: randomUUID(), name: "t", status: "ok", durationMs: 1, ...values })
        .then(
          () => "ok",
          (error: unknown) => safeErrorCode(error),
        );
    expect(await insert({ status: "error" })).toBe("23514");
    expect(await insert({ timeSavedMinutes: 480 })).toBe("ok");
    expect(await insert({ timeSavedMinutes: 481 })).toBe("23514");
    expect(await insert({ status: "error", code: "timeout", timeSavedMinutes: 5 })).toBe("23514");
    expect(await insert({ input: { text: "x".repeat(16_000) } })).toBe("23514");
    expect(await insert({ status: "error", code: "x" })).toBe("ok");
  });
});

describe("transcript tool calls", () => {
  it("returns each conversation's own calls only, and none to another client", async () => {
    const clientId = await newClient();
    const [first, second] = [await conversation(clientId), await conversation(clientId)];
    await recordToolCall(call(first, { name: "tool_first" }), db);
    await recordToolCall(call(second, { name: "tool_second" }), db);
    await recordToolCall(call(second, { name: "tool_second_again" }), db);

    expect((await transcript(asClient(clientId), first))?.toolCalls.map((c) => c.name)).toEqual(["tool_first"]);
    const found = await transcript(asClient(clientId), second);
    expect(found?.toolCalls.map((c) => c.name)).toEqual(["tool_second", "tool_second_again"]);
    expect(found?.toolCallCount).toBe(2);
    expect(await transcript(asClient(await newClient()), second)).toBeNull();
    expect((await transcript(admin, second))?.toolCalls).toHaveLength(2);
  });

  it("orders by at and then id, and caps the calls at the newest 1000 while counting all of them", async () => {
    const id = await conversation(await newClient());
    // 1002 calls, the last 3 at the same instant, so the id decides their order.
    await db.execute(sql`
      insert into cnv_tool_calls (conversation_id, turn_id, name, status, duration_ms, at)
      select ${id}::uuid, gen_random_uuid(), 'tool_' || n, 'ok', n, '2026-05-01T10:00:00Z'::timestamptz + make_interval(secs => least(n, 1000))
      from generate_series(1, 1002) n`);
    const found = await transcript(admin, id);
    expect(found?.toolCallCount).toBe(1002);
    expect(found?.toolCalls).toHaveLength(1000);
    // The two oldest are left out; the three at the last instant keep the order of their ids.
    const times = found?.toolCalls.map((c) => c.at.getTime()) ?? [];
    expect(times).toEqual(times.toSorted((a, b) => a - b));
    expect(found?.toolCalls[0]?.name).toBe("tool_3");
    const tied = found?.toolCalls.slice(-3) ?? [];
    expect(tied.map((c) => c.id)).toEqual(tied.map((c) => c.id).toSorted());
  });

  it("with a truncated transcript, returns only the calls from the oldest message shown on", async () => {
    const id = await conversation(await newClient());
    // 1001 more messages one second apart: the transcript keeps the newest 1000, and the oldest
    // of them is the 2nd of these (the 1st and the "hola" are left out).
    await db.execute(sql`
      insert into cnv_messages (conversation_id, role, text, at)
      select ${id}::uuid, 'user', 'm' || n, '2030-01-01T00:00:00Z'::timestamptz + make_interval(secs => n)
      from generate_series(1, 1001) n`);
    await db.execute(sql`update cnv_conversations set last_message_at = '2030-01-01T00:20:00Z' where id = ${id}::uuid`);
    await db.execute(sql`
      insert into cnv_tool_calls (conversation_id, turn_id, name, status, duration_ms, at) values
        (${id}::uuid, gen_random_uuid(), 'before_window', 'ok', 1, '2030-01-01T00:00:01.5Z'),
        (${id}::uuid, gen_random_uuid(), 'at_oldest', 'ok', 1, '2030-01-01T00:00:02Z'),
        (${id}::uuid, gen_random_uuid(), 'inside', 'ok', 1, '2030-01-01T00:10:00Z')`);
    const found = await transcript(admin, id);
    expect(found?.truncated).toBe(true);
    expect(found?.messages[0]?.text).toBe("m2");
    expect(found?.toolCalls.map((c) => c.name)).toEqual(["at_oldest", "inside"]);
    expect(found?.toolCallCount).toBe(3);
  });

  it("deleting the conversation deletes its calls and nobody else's", async () => {
    const clientId = await newClient();
    const [gone, kept] = [await conversation(clientId), await conversation(clientId)];
    await recordToolCall(call(gone), db);
    await recordToolCall(call(kept), db);
    await deleteConversation(admin, gone);
    expect(await countOf(gone)).toBe(0);
    expect(await countOf(kept)).toBe(1);
  });
});
