import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations } from "@/platform/db";
import { InvalidInputError } from "@/platform/domain";

import { acceptSend, analysisInput, appendAssistantMessage, appendVisitorMessage, existingIds, idleForAnalysis, openSession } from "./index";
import { cnvConversations } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

async function newClient(): Promise<string> {
  const id = randomUUID();
  await db.execute(sql`insert into cli_clients (id, name) values (${id}, ${`analysis-${id}`})`);
  return id;
}

const tag = () => `id_${randomUUID().replaceAll("-", "")}`;
const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);

/** A conversation with the given messages, whose last message is `minutesAgo` minutes old (microseconds included). */
async function conversation(clientId: string, botId: string, roles: Array<"user" | "assistant">, minutesAgo: number): Promise<string> {
  const { conversationId } = await openSession({ clientId, botId, appearanceId: "app_x", language: "es" }, db);
  for (const [index, role] of roles.entries()) {
    const text = `message ${index}`;
    if (role === "user") await appendVisitorMessage({ conversationId, text }, db);
    else await appendAssistantMessage({ conversationId, text, complete: true }, db);
  }
  await db.update(cnvConversations).set({ lastMessageAt: sql`now() - make_interval(mins => ${minutesAgo}) + interval '123 microseconds'` }).where(eq(cnvConversations.id, conversationId));
  return conversationId;
}

const base = { idleMinutes: 30, since, limit: 100, analyzed: [], maxRuns: 3 };

describe("existingIds", () => {
  it("keeps only the conversations that exist and refuses a malformed id", async () => {
    const client = await newClient();
    const a = await conversation(client, tag(), ["user", "assistant"], 60);
    const gone = randomUUID();
    expect((await existingIds([a, gone, a.toUpperCase()])).toSorted()).toEqual([a]);
    expect(await existingIds([])).toEqual([]);
    await expect(existingIds(["nope"])).rejects.toThrow(InvalidInputError);
    await expect(existingIds(Array.from({ length: 501 }, () => randomUUID()))).rejects.toThrow(InvalidInputError);
  });
});

describe("idleForAnalysis", () => {
  it("lists idle conversations with a visitor message and an answer, and nothing else, oldest first", async () => {
    const client = await newClient();
    const bot = tag();
    const old = await conversation(client, bot, ["user", "assistant"], 300);
    const idle = await conversation(client, bot, ["user", "assistant", "user"], 31);
    await conversation(client, bot, ["user", "assistant"], 5); // still active
    await conversation(client, bot, ["user"], 120); // the bot never answered
    await conversation(client, bot, ["assistant"], 120); // no visitor message
    await conversation(client, bot, ["user", "assistant"], 8 * 24 * 60); // older than the window
    const found = (await idleForAnalysis(base)).filter((row) => row.botId === bot);
    expect(found.map((row) => row.id)).toEqual([old, idle]);
    expect(found[1]).toMatchObject({ clientId: client, botId: bot, appearanceId: "app_x", visitorMessages: 2, assistantMessages: 1 });
    // No text, whatever the row carries.
    expect(JSON.stringify(found)).not.toContain("message 0");
  });

  it("brings back an analysed conversation whose cut answer was replaced (CNV-D21)", async () => {
    const bot = tag();
    const { conversationId } = await openSession({ clientId: await newClient(), botId: bot, appearanceId: "app_x", language: "es" }, db);
    const send = { conversationId, sendId: "0123456789abcdef0123456789abcdef" };
    await acceptSend({ ...send, attempt: 1, text: "Hola" }, db);
    await appendAssistantMessage({ ...send, text: "Bue", complete: false }, db);
    const age = (minutes: number) => db.update(cnvConversations).set({ lastMessageAt: sql`${cnvConversations.lastMessageAt} - make_interval(mins => ${minutes})` }).where(eq(cnvConversations.id, conversationId));
    await age(120);
    const analyzed = [{ id: conversationId, analyzedUntil: new Date(Date.now() - 119 * 60_000), runs: 1 }];
    const candidates = async () => (await idleForAnalysis({ ...base, analyzed })).filter((row) => row.botId === bot).map((row) => row.id);
    expect(await candidates()).toEqual([]);

    await acceptSend({ ...send, attempt: 2, text: "Hola" }, db);
    await appendAssistantMessage({ ...send, text: "Buenas", complete: true }, db);
    await age(31);
    expect(await candidates()).toEqual([conversationId]);
  });

  it("leaves out what analytics says is analysed up to the last message or out of runs, and brings back a resumed one", async () => {
    const client = await newClient();
    const bot = tag();
    const done = await conversation(client, bot, ["user", "assistant"], 90);
    const capped = await conversation(client, bot, ["user", "assistant"], 90);
    const resumed = await conversation(client, bot, ["user", "assistant"], 90);
    const retry = await conversation(client, bot, ["user", "assistant"], 90);
    const [doneRow] = (await idleForAnalysis(base)).filter((row) => row.id === done);
    const lastMessageAt = (doneRow as { lastMessageAt: Date }).lastMessageAt;
    const analyzed = [
      // The date the call returned is the one it compares: no microsecond makes it look new again.
      { id: done, analyzedUntil: lastMessageAt, runs: 1 },
      { id: capped, analyzedUntil: new Date(0), runs: 3 },
      { id: resumed, analyzedUntil: new Date(lastMessageAt.getTime() - 1000), runs: 1 },
      { id: retry, analyzedUntil: new Date(0), runs: 2 },
    ];
    const ids = (await idleForAnalysis({ ...base, analyzed })).filter((row) => row.botId === bot).map((row) => row.id);
    expect(ids.toSorted()).toEqual([resumed, retry].toSorted());
    // The cap is the caller's: with a higher one the capped conversation is back.
    expect((await idleForAnalysis({ ...base, analyzed, maxRuns: 4 })).map((row) => row.id)).toContain(capped);
  });

  it("honours the limit, goes on after a conversation, leaves bots out, and rejects bad input", async () => {
    const client = await newClient();
    const bot = tag();
    const first = await conversation(client, bot, ["user", "assistant"], 200);
    const second = await conversation(client, bot, ["user", "assistant"], 100);
    expect((await idleForAnalysis(base)).filter((row) => row.botId === bot).map((row) => row.id)).toEqual([first, second]);
    const [head] = (await idleForAnalysis(base)).filter((row) => row.id === first);
    const after = { position: head!.position, id: head!.id };
    // The one it is given does not come back, although the database keeps microseconds the date does not hold.
    expect((await idleForAnalysis({ ...base, after })).filter((row) => row.botId === bot).map((row) => row.id)).toEqual([second]);
    // Conversations with the same instant are told apart by id: none is lost between two pages.
    await db.execute(sql`update cnv_conversations set last_message_at = (select last_message_at from cnv_conversations where id = ${first}) where id = ${second}`);
    const [low, high] = [first, second].toSorted() as [string, string];
    const tied = (await idleForAnalysis(base)).filter((row) => row.botId === bot);
    expect(tied.map((row) => row.id)).toEqual([low, high]);
    expect((await idleForAnalysis({ ...base, after: { position: tied[0]!.position, id: low } })).filter((row) => row.botId === bot).map((row) => row.id)).toEqual([high]);
    expect((await idleForAnalysis({ ...base, skipBots: [bot] })).filter((row) => row.botId === bot)).toEqual([]);
    expect(await idleForAnalysis({ ...base, limit: 1 })).toHaveLength(1);
    await expect(idleForAnalysis({ ...base, skipBots: Array.from({ length: 201 }, tag) })).rejects.toThrow(InvalidInputError);
    await expect(idleForAnalysis({ ...base, idleMinutes: 0 })).rejects.toThrow(InvalidInputError);
    await expect(idleForAnalysis({ ...base, limit: 101 })).rejects.toThrow(InvalidInputError);
    await expect(idleForAnalysis({ ...base, after: { position: "yesterday", id: first } })).rejects.toThrow(InvalidInputError);
  });
});

describe("analysisInput", () => {
  it("gives the role and text of every message that fits, oldest first, with the last message's date: no limit on how many", async () => {
    const client = await newClient();
    const id = await conversation(client, tag(), Array.from({ length: 134 }, (_, index) => (index % 2 === 0 ? "user" : "assistant")), 60);
    const input = await analysisInput(id);
    expect(input?.messages).toHaveLength(134);
    expect(input?.messages[0]).toEqual({ role: "user", text: "message 0", feedback: null });
    expect(input?.messages.at(-1)).toEqual({ role: "assistant", text: "message 133", feedback: null });
    const [row] = await db.select({ at: sql<string>`floor(extract(epoch from date_trunc('milliseconds', last_message_at)) * 1000)::bigint` }).from(cnvConversations).where(eq(cnvConversations.id, id));
    expect(input?.lastMessageAt.getTime()).toBe(Number(row?.at));
  });

  it("keeps the most recent messages within 100,000 characters and cuts a single newer one that is longer", async () => {
    const client = await newClient();
    const { conversationId } = await openSession({ clientId: client, botId: tag(), appearanceId: "app_x", language: "es" }, db);
    await appendVisitorMessage({ conversationId, text: "old question" }, db);
    for (const letter of ["a", "b", "c"]) await appendAssistantMessage({ conversationId, text: letter.repeat(40_000), complete: true }, db);
    const input = await analysisInput(conversationId);
    expect(input?.messages.map((message) => message.text[0])).toEqual(["b", "c"]);
    expect(input?.messages.reduce((total, message) => total + message.text.length, 0)).toBeLessThanOrEqual(100_000);

    await appendAssistantMessage({ conversationId, text: "z".repeat(150_000), complete: false }, db);
    const long = await analysisInput(conversationId);
    expect(long?.messages).toHaveLength(1);
    expect(long?.messages[0]?.text).toHaveLength(100_000);
  });

  it("is null for an unknown id and for a conversation without messages, and rejects a malformed id", async () => {
    const client = await newClient();
    const { conversationId } = await openSession({ clientId: client, botId: tag(), appearanceId: "app_x", language: "es" }, db);
    expect(await analysisInput(conversationId)).toBeNull();
    expect(await analysisInput(randomUUID())).toBeNull();
    await expect(analysisInput("nope")).rejects.toThrow(InvalidInputError);
  });
});
