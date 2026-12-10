import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { auditFor } from "@/platform/audit";
import { closeDb, createDb, InvalidCursorError, runMigrations } from "@/platform/db";
import { InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import {
  appendAssistantMessage,
  appendVisitorMessage,
  authenticate,
  conversationClient,
  ConversationsStoreError,
  deleteConversation,
  listConversations,
  openSession,
  transcript,
  type ConversationSummary,
  type ListConversationsInput,
} from "./index";
import { cnvConversations, cnvMessages } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

const tag = () => randomUUID().slice(0, 8);

async function newClient(): Promise<string> {
  const id = randomUUID();
  await db.execute(sql`insert into cli_clients (id, name) values (${id}, ${`panel-${id}`})`);
  return id;
}

type Turn = ["user" | "assistant", string];

/** A conversation with the given messages in order; `lastMessageAt` overrides the time of its last message. */
async function conversation(
  clientId: string,
  options: { botId: string; appearanceId?: string; turns?: Turn[]; lastMessageAt?: string },
) {
  return (await session(clientId, options)).conversationId;
}

/** Like `conversation`, and also returns the widget token. */
async function session(
  clientId: string,
  { botId, appearanceId = `app_${tag()}`, turns = [], lastMessageAt }: { botId: string; appearanceId?: string; turns?: Turn[]; lastMessageAt?: string },
) {
  const { conversationId, token } = await openSession({ clientId, botId, appearanceId, language: "es" }, db);
  for (const [role, text] of turns) {
    if (role === "user") await appendVisitorMessage({ conversationId, text }, db);
    else await appendAssistantMessage({ conversationId, text, complete: true }, db);
  }
  if (lastMessageAt) {
    await db.update(cnvConversations).set({ lastMessageAt: sql`${lastMessageAt}::timestamptz` }).where(eq(cnvConversations.id, conversationId));
  }
  return { conversationId, token };
}

const ids = (items: ConversationSummary[]) => items.map((item) => item.id);

/** The class name of the error a call rejects with, or "ok". */
const outcome = (run: () => Promise<unknown>) => run().then(() => "ok", (error: unknown) => (error as Error).constructor.name);

async function allPages(scope: Scope, input: Omit<ListConversationsInput, "cursor" | "limit">, limit: number) {
  const found: ConversationSummary[] = [];
  let cursor: string | undefined;
  do {
    const page = await listConversations(scope, { ...input, limit, cursor });
    found.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return found;
}

describe("listConversations", () => {
  it("lists only conversations with messages, newest message first, and pages through them", async () => {
    const clientId = await newClient();
    const botId = `bot_${tag()}`;
    await conversation(clientId, { botId }); // opened, never written to
    const oldest = await conversation(clientId, { botId, turns: [["user", "uno"]], lastMessageAt: "2026-03-01T10:00:00Z" });
    // Same last message: the larger id comes first.
    const tiedA = await conversation(clientId, { botId, turns: [["user", "dos"]], lastMessageAt: "2026-03-02T10:00:00Z" });
    const tiedB = await conversation(clientId, { botId, turns: [["user", "tres"]], lastMessageAt: "2026-03-02T10:00:00Z" });
    const newest = await conversation(clientId, { botId, turns: [["user", "cuatro"]], lastMessageAt: "2026-03-03T10:00:00Z" });
    const expected = [newest, ...[tiedA, tiedB].toSorted().toReversed(), oldest];

    const first = await listConversations(asClient(clientId), { botId, limit: 2 });
    expect(first.total).toBe(4);
    expect(first.nextCursor).not.toBeNull();
    expect(ids(first.items)).toEqual(expected.slice(0, 2));
    expect(ids(await allPages(asClient(clientId), { botId }, 1))).toEqual(expected);
    expect(ids(await allPages(asClient(clientId), { botId }, 3))).toEqual(expected);
  });

  it("summarizes a conversation: counts, first question and first answer after it, in excerpts", async () => {
    const clientId = await newClient();
    const botId = `bot_${tag()}`;
    await conversation(clientId, {
      botId,
      turns: [
        ["user", `${"x".repeat(199)}😀 and the rest of a long question`],
        ["user", "second question"],
        ["assistant", "y".repeat(500)],
        ["assistant", "second answer"],
      ],
    });
    await conversation(clientId, { botId, turns: [["user", "only a question"]], lastMessageAt: "2026-01-01T00:00:00Z" });

    const { items } = await listConversations(asClient(clientId), { botId, limit: 10 });
    expect(items).toHaveLength(2);
    // The excerpt ends before the emoji, whose two code units straddle the 200 limit.
    expect(items[0]).toMatchObject({ clientId, botId, language: "es", messageCount: 4, question: "x".repeat(199), answer: "y".repeat(200) });
    expect(items[0]?.startedAt).toBeInstanceOf(Date);
    expect(items[0]?.lastMessageAt).toBeInstanceOf(Date);
    expect(items[1]).toMatchObject({ messageCount: 1, question: "only a question", answer: null });
  });

  it("takes the answer after the question, not an assistant message that came before it", async () => {
    const clientId = await newClient();
    const botId = `bot_${tag()}`;
    const id = await conversation(clientId, { botId });
    // The API never writes an assistant message first; a welcome message imported later might.
    await db.execute(sql`
      insert into cnv_messages (conversation_id, role, text) values
        (${id}::uuid, 'assistant', 'welcome'), (${id}::uuid, 'user', 'question'), (${id}::uuid, 'assistant', 'answer')`);
    await db.execute(sql`update cnv_conversations set last_message_at = now() where id = ${id}::uuid`);
    expect((await listConversations(asClient(clientId), { botId, limit: 10 })).items[0]).toMatchObject({ question: "question", answer: "answer" });
  });

  it("filters by bot and appearance", async () => {
    const clientId = await newClient();
    const [botA, botB] = [`bot_${tag()}`, `bot_${tag()}`];
    const [appA, appB] = [`app_${tag()}`, `app_${tag()}`];
    const turns: Turn[] = [["user", "hola"]];
    const a1 = await conversation(clientId, { botId: botA, appearanceId: appA, turns });
    const a2 = await conversation(clientId, { botId: botA, appearanceId: appB, turns });
    const b1 = await conversation(clientId, { botId: botB, appearanceId: appA, turns });
    const scope = asClient(clientId);

    expect((await listConversations(scope, { botId: botA, limit: 10 })).items.map((i) => i.id).toSorted()).toEqual([a1, a2].toSorted());
    expect(ids((await listConversations(scope, { botId: botA, appearanceId: appB, limit: 10 })).items)).toEqual([a2]);
    expect((await listConversations(scope, { appearanceId: appA, limit: 10 })).items.map((i) => i.id).toSorted()).toEqual([a1, b1].toSorted());
    expect((await listConversations(scope, { botId: botA, appearanceId: appB, limit: 10 })).total).toBe(1);
  });

  describe("date range on the last message", () => {
    const bot = `bot_${tag()}`;
    let clientId: string;
    let scope: Scope;
    let march10: string;
    let march11: string;
    let march12: string;

    beforeAll(async () => {
      clientId = await newClient();
      scope = asClient(clientId);
      const turns: Turn[] = [["user", "hola"]];
      march10 = await conversation(clientId, { botId: bot, turns, lastMessageAt: "2026-03-10T12:00:00Z" });
      march11 = await conversation(clientId, { botId: bot, turns, lastMessageAt: "2026-03-11T00:00:00Z" });
      march12 = await conversation(clientId, { botId: bot, turns, lastMessageAt: "2026-03-12T08:00:00Z" });
    });

    const range = async (input: { from?: string; to?: string }) =>
      (await listConversations(scope, { botId: bot, ...input, limit: 10 })).items.map((i) => i.id).toSorted();

    it("includes `from` and covers the whole UTC day of a date `to`", async () => {
      expect(await range({ from: "2026-03-11" })).toEqual([march11, march12].toSorted());
      expect(await range({ to: "2026-03-11" })).toEqual([march10, march11].toSorted());
      expect(await range({ from: "2026-03-11", to: "2026-03-11" })).toEqual([march11]);
    });

    it("includes the instant of a datetime `from`, whatever its offset or fraction of a second", async () => {
      expect(await range({ from: "2026-03-11T01:00:00.000+01:00" })).toEqual([march11, march12].toSorted());
      expect(await range({ from: "2026-03-11T00:00:00.5Z" })).toEqual([march12]);
      expect(await range({ from: "2026-03-10T19:00:00-05:00", to: "2026-03-11T00:00:00.001Z" })).toEqual([march11]);
    });

    it("excludes the instant of a datetime `to`, offsets included", async () => {
      expect(await range({ to: "2026-03-11T00:00:00Z" })).toEqual([march10]);
      expect(await range({ to: "2026-03-11T01:00:00+01:00" })).toEqual([march10]);
      expect(await range({ from: "2026-03-11T00:00:00.000Z", to: "2026-03-12T08:00:01Z" })).toEqual([march11, march12].toSorted());
    });

    it.each([
      ["an impossible date", { from: "2026-02-30" }, "from"],
      ["free text", { to: "yesterday" }, "to"],
      ["a datetime without an offset", { from: "2026-03-11T10:00" }, "from"],
      ["a year out of range", { to: "0001-01-01" }, "to"],
    ])("rejects %s", async (_, input, field) => {
      const error = await listConversations(scope, { ...input, limit: 10 }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(InvalidInputError);
      expect((error as InvalidInputError).fields).toEqual({ [field]: "invalid" });
    });
  });

  it("gives the admin every client's conversations, or one client's when named", async () => {
    const [one, two] = [await newClient(), await newClient()];
    const botId = `bot_${tag()}`;
    const turns: Turn[] = [["user", "hola"]];
    const first = await conversation(one, { botId, turns });
    const second = await conversation(two, { botId, turns });

    const all = await listConversations(admin, { botId, limit: 10 });
    expect(all.items.map((i) => i.id).toSorted()).toEqual([first, second].toSorted());
    expect(all.total).toBe(2);
    expect(ids((await listConversations(admin, { botId, clientId: two, limit: 10 })).items)).toEqual([second]);
  });

  it("gives a client user only its own client's conversations, whatever it asks for", async () => {
    const [one, two] = [await newClient(), await newClient()];
    const botId = `bot_${tag()}`;
    const turns: Turn[] = [["user", "hola"]];
    const own = await conversation(one, { botId, turns });
    await conversation(two, { botId, turns });

    expect(ids((await listConversations(asClient(one), { botId, clientId: two, limit: 10 })).items)).toEqual([own]);
    expect((await listConversations(asClient(one), { botId, limit: 10 })).total).toBe(1);
  });

  it("answers an empty page to a malformed id in a filter, as to one that matches nothing", async () => {
    const empty = { items: [], nextCursor: null, total: 0, totalCapped: false };
    expect(await listConversations(admin, { clientId: "not-a-uuid", limit: 10 })).toEqual(empty);
    expect(await listConversations(admin, { botId: "has spaces", limit: 10 })).toEqual(empty);
    expect(await listConversations(admin, { appearanceId: "a/b", limit: 10 })).toEqual(empty);
    expect(await listConversations(admin, { botId: `bot_${tag()}`, limit: 10 })).toEqual(empty);
  });

  it("treats blank filters as no filter, as the panel form sends them", async () => {
    const clientId = await newClient();
    const botId = `bot_${tag()}`;
    const id = await conversation(clientId, { botId, turns: [["user", "hola"]] });
    const blank = { clientId: "", botId: "", appearanceId: "", from: "", to: "" };
    expect(ids((await listConversations(asClient(clientId), { ...blank, limit: 10 })).items)).toEqual([id]);
    // For the admin, a blank client id lists every client's, and the bot still narrows it.
    expect(ids((await listConversations(admin, { ...blank, botId, limit: 10 })).items)).toEqual([id]);
    expect((await listConversations(admin, { ...blank, limit: 10 })).total).toBeGreaterThanOrEqual(1);
  });

  it.each([
    ["an empty client id", ""],
    ["a malformed client id", "not-a-uuid"],
  ])("shows a client scope with %s nothing at all", async (_, forgedClientId) => {
    const clientId = await newClient();
    await conversation(clientId, { botId: `bot_${tag()}`, turns: [["user", "hola"]] });
    const forged: Scope = { kind: "client", userId: randomUUID(), clientId: forgedClientId };
    const empty = { items: [], nextCursor: null, total: 0, totalCapped: false };
    expect(await listConversations(forged, { limit: 10 })).toEqual(empty);
    expect(await listConversations(forged, { clientId, limit: 10 })).toEqual(empty);
  });

  it("counts the total up to the cap and says when there are more, within the scope", async () => {
    const clientId = await newClient();
    const botId = `bot_${tag()}`;
    for (let i = 0; i < 3; i += 1) await conversation(clientId, { botId, turns: [["user", "hola"]] });
    await conversation(await newClient(), { botId, turns: [["user", "hola"]] });

    const read = (totalCap: number) => listConversations(asClient(clientId), { limit: 1, totalCap });
    expect(await read(3)).toMatchObject({ total: 3, totalCapped: false });
    expect(await read(2)).toMatchObject({ total: 2, totalCapped: true });
    expect(await listConversations(admin, { botId, limit: 1, totalCap: 3 })).toMatchObject({ total: 3, totalCapped: true });
  });

  it("rejects a bad cursor with InvalidCursorError, not a store error", async () => {
    const error = await listConversations(admin, { cursor: "invalid-cursor", limit: 10 }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(InvalidCursorError);
    expect(error).not.toBeInstanceOf(ConversationsStoreError);
  });

  it("does not let a cursor of one scope work in another", async () => {
    const clientId = await newClient();
    const botId = `bot_${tag()}`;
    const turns: Turn[] = [["user", "hola"]];
    await conversation(clientId, { botId, turns });
    await conversation(clientId, { botId, turns });
    const adminCursor = (await listConversations(admin, { botId, limit: 1 })).nextCursor;
    const clientCursor = (await listConversations(asClient(clientId), { botId, limit: 1 })).nextCursor;
    expect([adminCursor, clientCursor].every((cursor) => cursor !== null)).toBe(true);

    const invented = await outcome(() => listConversations(asClient(clientId), { botId, cursor: "invalid-cursor", limit: 1 }));
    expect(invented).toBe("InvalidCursorError");
    expect(await outcome(() => listConversations(asClient(clientId), { botId, cursor: adminCursor as string, limit: 1 }))).toBe(invented);
    expect(await outcome(() => listConversations(admin, { botId, cursor: clientCursor as string, limit: 1 }))).toBe(invented);
  });

  it("answers a filter on another client's bot or appearance exactly as it answers one that does not exist", async () => {
    const [one, two] = [await newClient(), await newClient()];
    const [botId, appearanceId] = [`bot_${tag()}`, `app_${tag()}`];
    await conversation(two, { botId, appearanceId, turns: [["user", "hola"]] });
    const scope = asClient(one);
    const unknown = await listConversations(scope, { botId: `bot_${tag()}`, appearanceId: `app_${tag()}`, limit: 10 });
    expect(unknown).toEqual({ items: [], nextCursor: null, total: 0, totalCapped: false });
    expect(await listConversations(scope, { botId, limit: 10 })).toEqual(unknown);
    expect(await listConversations(scope, { appearanceId, limit: 10 })).toEqual(unknown);
  });

  it("rejects input that is not a query", async () => {
    await expect(listConversations(admin, { limit: 0 })).rejects.toBeInstanceOf(InvalidInputError);
    await expect(listConversations(admin, { limit: 10, botId: "x".repeat(129) })).rejects.toBeInstanceOf(InvalidInputError);
  });
});

describe("listConversations by ids", () => {
  it("keeps the named conversations the scope can see, and an empty or unusable list is an empty page", async () => {
    const [a, b] = [await newClient(), await newClient()];
    const botId = `bot_${tag()}`;
    const turns: Turn[] = [["user", "hola"], ["assistant", "hola"]];
    const first = await conversation(a, { botId, turns, lastMessageAt: "2026-05-01T00:00:00Z" });
    const second = await conversation(a, { botId, turns, lastMessageAt: "2026-05-02T00:00:00Z" });
    await conversation(a, { botId, turns, lastMessageAt: "2026-05-03T00:00:00Z" });
    const foreign = await conversation(b, { botId, turns });

    const asA = await listConversations(asClient(a), { ids: [first, second, foreign, randomUUID(), "malformed"], limit: 25 });
    // Newest last message first, as always, and the total is of the named ones only.
    expect(asA.items.map((item) => item.id)).toEqual([second, first]);
    expect(asA.total).toBe(2);
    expect((await listConversations(admin, { ids: [first, foreign], limit: 25 })).total).toBe(2);
    for (const unseen of [[], [foreign], ["malformed"]]) {
      expect(await listConversations(asClient(a), { ids: unseen, limit: 25 })).toEqual({ items: [], nextCursor: null, total: 0, totalCapped: false });
    }
    await expect(listConversations(admin, { ids: Array.from({ length: 101 }, () => randomUUID()), limit: 25 })).rejects.toThrow(InvalidInputError);
  });
});

describe("transcript", () => {
  it("returns the summary and every message, oldest first", async () => {
    const clientId = await newClient();
    const id = await conversation(clientId, {
      botId: `bot_${tag()}`,
      turns: [
        ["user", "hola"],
        ["assistant", "¿en qué te ayudo?"],
        ["user", "horarios"],
      ],
    });
    const result = await transcript(asClient(clientId), id);
    expect(result?.conversation).toMatchObject({ id, clientId, messageCount: 3, question: "hola", answer: "¿en qué te ayudo?" });
    expect(result?.messages.map(({ role, text, complete }) => ({ role, text, complete }))).toEqual([
      { role: "user", text: "hola", complete: true },
      { role: "assistant", text: "¿en qué te ayudo?", complete: true },
      { role: "user", text: "horarios", complete: true },
    ]);
    expect(result?.messages[0]?.at).toBeInstanceOf(Date);
    expect(result?.truncated).toBe(false);
  });

  it("gives the admin any client's conversation", async () => {
    const clientId = await newClient();
    const id = await conversation(clientId, { botId: `bot_${tag()}`, turns: [["user", "hola"]] });
    expect((await transcript(admin, id))?.conversation.id).toBe(id);
  });

  it("answers null for a malformed id, an unknown one, another client's and a conversation without messages", async () => {
    const [one, two] = [await newClient(), await newClient()];
    const written = await conversation(one, { botId: `bot_${tag()}`, turns: [["user", "hola"]] });
    const empty = await conversation(one, { botId: `bot_${tag()}` });
    expect(await transcript(asClient(two), written)).toBeNull();
    expect(await transcript(asClient(one), randomUUID())).toBeNull();
    expect(await transcript(asClient(one), "not-a-uuid")).toBeNull();
    expect(await transcript(asClient(one), empty)).toBeNull();
    expect(await transcript(admin, empty)).toBeNull();
  });

  it("shows nothing to a client scope without a valid client id", async () => {
    const clientId = await newClient();
    const id = await conversation(clientId, { botId: `bot_${tag()}`, turns: [["user", "hola"]] });
    for (const forged of ["", "not-a-uuid"]) {
      expect(await transcript({ kind: "client", userId: randomUUID(), clientId: forged }, id)).toBeNull();
    }
  });

  it("returns the most recent messages within 200 000 characters, and says when it left older ones out", async () => {
    const clientId = await newClient();
    const botId = `bot_${tag()}`;
    const big = async (count: number) => {
      const id = await conversation(clientId, { botId, turns: [["user", "first"]] });
      // 50 000 characters each (a digit and 49 999 x), the most an answer can hold.
      await db.execute(sql`
        insert into cnv_messages (conversation_id, role, text)
        select ${id}::uuid, 'assistant', n || repeat('x', 49_999) from generate_series(1, ${count}) n`);
      return id;
    };

    // First message plus 4 x 50 000 = 200 005: the oldest message does not fit; the budget is inclusive at 200 000.
    const over = await transcript(asClient(clientId), await big(4));
    expect(over?.truncated).toBe(true);
    expect(over?.messages.map((m) => m.text.slice(0, 1))).toEqual(["1", "2", "3", "4"]);
    expect(over?.messages.reduce((total, m) => total + m.text.length, 0)).toBeLessThanOrEqual(200_000);

    const more = await transcript(asClient(clientId), await big(6));
    expect(more?.conversation.messageCount).toBe(7);
    expect(more?.messages.map((m) => m.text.slice(0, 1))).toEqual(["3", "4", "5", "6"]);
    expect(more?.truncated).toBe(true);
  });

  it("is not truncated when everything fits the character budget exactly", async () => {
    const clientId = await newClient();
    const id = await conversation(clientId, { botId: `bot_${tag()}` });
    await db.execute(sql`
      insert into cnv_messages (conversation_id, role, text)
      select ${id}::uuid, 'assistant', repeat('x', 50_000) from generate_series(1, 4) n`);
    await db.execute(sql`update cnv_conversations set last_message_at = now() where id = ${id}::uuid`);
    const result = await transcript(asClient(clientId), id);
    expect(result?.messages).toHaveLength(4);
    expect(result?.truncated).toBe(false);
  });

  it("returns the most recent 1000 messages and says when there are more", async () => {
    const clientId = await newClient();
    const botId = `bot_${tag()}`;
    const fill = async (count: number) => {
      const id = await conversation(clientId, { botId, turns: [["user", "first"]] });
      await db.execute(sql`
        insert into cnv_messages (conversation_id, role, text)
        select ${id}::uuid, case when n % 2 = 0 then 'assistant' else 'user' end, 'm' || n from generate_series(2, ${count}) n`);
      return id;
    };

    const exact = await transcript(asClient(clientId), await fill(1000));
    expect(exact?.messages).toHaveLength(1000);
    expect(exact?.truncated).toBe(false);
    expect(exact?.messages[0]?.text).toBe("first");

    const over = await transcript(asClient(clientId), await fill(1001));
    expect(over?.conversation.messageCount).toBe(1001);
    expect(over?.messages).toHaveLength(1000);
    expect(over?.truncated).toBe(true);
    expect([over?.messages[0]?.text, over?.messages.at(-1)?.text]).toEqual(["m2", "m1001"]);
  });
});

const exists = async (id: string) =>
  (await db.select({ id: cnvConversations.id }).from(cnvConversations).where(eq(cnvConversations.id, id))).length === 1;
const messageCount = async (id: string) => (await db.select().from(cnvMessages).where(eq(cnvMessages.conversationId, id))).length;

describe("deleteConversation", () => {
  it("answers NotFoundError and deletes nothing for a malformed, unknown or another client's id", async () => {
    const [one, two] = [await newClient(), await newClient()];
    const id = await conversation(one, { botId: `bot_${tag()}`, turns: [["user", "hola"], ["assistant", "hola"]] });

    for (const target of ["not-a-uuid", randomUUID(), id]) {
      const scope = target === id ? asClient(two) : asClient(one);
      await expect(deleteConversation(scope, target)).rejects.toBeInstanceOf(NotFoundError);
    }
    expect(await exists(id)).toBe(true);
    expect(await messageCount(id)).toBe(2);
    expect((await auditFor({ type: "conversation", id }, { limit: 5 })).items).toEqual([]);
  });

  it("deletes the client's own conversation with its messages and records who did it", async () => {
    const clientId = await newClient();
    const scope = asClient(clientId);
    const id = await conversation(clientId, { botId: `bot_${tag()}`, turns: [["user", "Soy Ana García"], ["assistant", "hola"]] });
    await deleteConversation(scope, id);

    expect(await exists(id)).toBe(false);
    expect(await messageCount(id)).toBe(0);
    expect(await transcript(scope, id)).toBeNull();
    const { items } = await auditFor({ type: "conversation", id }, { limit: 5 });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      actor: { type: "user", id: scope.userId },
      subject: { type: "conversation", id, clientId },
      change: { action: "conversation.delete", fields: [] },
    });
    expect(JSON.stringify(items)).not.toContain("Ana");
    await expect(deleteConversation(scope, id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("also deletes a conversation that has no messages, which neither the list nor the transcript show", async () => {
    const clientId = await newClient();
    const [own, foreign] = [await conversation(clientId, { botId: `bot_${tag()}` }), await conversation(await newClient(), { botId: `bot_${tag()}` })];
    await expect(deleteConversation(asClient(clientId), foreign)).rejects.toBeInstanceOf(NotFoundError);
    await deleteConversation(asClient(clientId), own);
    expect(await exists(own)).toBe(false);
    expect(await exists(foreign)).toBe(true);
  });

  it("stops the widget token from working", async () => {
    const clientId = await newClient();
    const { conversationId, token } = await session(clientId, { botId: `bot_${tag()}`, turns: [["user", "hola"]] });
    expect(await authenticate({ token }, db)).toMatchObject({ conversationId });
    await deleteConversation(asClient(clientId), conversationId);
    expect(await authenticate({ token }, db)).toBeNull();
  });

  it("deletes nothing when the audit entry cannot be written", async () => {
    const clientId = await newClient();
    const id = await conversation(clientId, { botId: `bot_${tag()}`, turns: [["user", "hola"], ["assistant", "hola"]] });
    // Not an identifier: the audit entry is refused, after the delete ran.
    const badActor: Scope = { kind: "client", userId: "con espacios", clientId };
    const error = await deleteConversation(badActor, id).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConversationsStoreError);
    expect(error).toMatchObject({ code: "InvalidRecordError" });
    expect(await exists(id)).toBe(true);
    expect(await messageCount(id)).toBe(2);
  });

  it("answers NotFoundError to a client scope without a valid client id", async () => {
    const clientId = await newClient();
    const id = await conversation(clientId, { botId: `bot_${tag()}`, turns: [["user", "hola"]] });
    for (const forged of ["", "not-a-uuid"]) {
      await expect(deleteConversation({ kind: "client", userId: randomUUID(), clientId: forged }, id)).rejects.toBeInstanceOf(NotFoundError);
    }
    expect(await exists(id)).toBe(true);
  });

  it("lets the admin delete any client's conversation", async () => {
    const clientId = await newClient();
    const id = await conversation(clientId, { botId: `bot_${tag()}`, turns: [["user", "hola"]] });
    await deleteConversation(admin, id);
    expect(await exists(id)).toBe(false);
    expect((await auditFor({ type: "conversation", id }, { limit: 5 })).items[0]?.actor).toEqual({ type: "admin", id: admin.userId });
  });

  it("makes a turn that is still streaming fail its answer write with a store error, not a crash", async () => {
    const clientId = await newClient();
    const id = await conversation(clientId, { botId: `bot_${tag()}`, turns: [["user", "hola"]] });
    await deleteConversation(asClient(clientId), id);
    // 23503: foreign_key_violation, the conversation is gone.
    await expect(appendAssistantMessage({ conversationId: id, text: "tarde", complete: true }, db)).rejects.toMatchObject({
      name: ConversationsStoreError.name,
      code: "23503",
    });
  });
});
describe("conversationClient", () => {
  it("gives the client of a conversation the scope can delete, with or without messages, and null for any other", async () => {
    const [mine, other] = [await newClient(), await newClient()];
    const written = await conversation(mine, { botId: `bot_${tag()}`, turns: [["user", "hola"]] });
    const empty = await conversation(mine, { botId: `bot_${tag()}` });
    const foreign = await conversation(other, { botId: `bot_${tag()}`, turns: [["user", "hola"]] });

    for (const id of [written, empty]) {
      expect(await conversationClient(asClient(mine), id)).toBe(mine);
      expect(await conversationClient(admin, id)).toBe(mine);
    }
    // Another client's, an unknown one, a malformed one and a forged scope all answer the same.
    expect(await conversationClient(asClient(mine), foreign)).toBeNull();
    expect(await conversationClient(asClient(mine), randomUUID())).toBeNull();
    expect(await conversationClient(asClient(mine), "not-an-id")).toBeNull();
    expect(await conversationClient({ kind: "client", userId: randomUUID(), clientId: "not-a-uuid" }, written)).toBeNull();
  });
});
