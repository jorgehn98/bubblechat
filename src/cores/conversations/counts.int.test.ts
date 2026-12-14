import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, type Scope } from "@/platform/domain";

import { countConversations, countMessages, minutesSavedByTools, openSession, recordToolCall, toolUses } from "./index";
import { cnvConversations, cnvMessages, cnvToolCalls } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });
const since = new Date("2026-11-09T10:30:00.000Z");

async function newClient(): Promise<string> {
  const id = randomUUID();
  await db.execute(sql`insert into cli_clients (id, name) values (${id}, ${`counts-${id}`})`);
  return id;
}

/** A conversation whose last message is at `lastMessageAt`, or that never had a message (null). */
async function conversation(clientId: string, botId: string, appearanceId: string, lastMessageAt: string | null): Promise<void> {
  const { conversationId } = await openSession({ clientId, botId, appearanceId, language: "es" }, db);
  if (lastMessageAt !== null) {
    await db.update(cnvConversations).set({ lastMessageAt: sql`${lastMessageAt}::timestamptz` }).where(eq(cnvConversations.id, conversationId));
  }
}

describe("countConversations", () => {
  it("counts per client, bot and appearance from one grouped read, leaving out groups with none", async () => {
    const [a, b] = [await newClient(), await newClient()];
    const [bot1, bot2, app1, app2] = [1, 2, 3, 4].map(() => `id_${randomUUID().replaceAll("-", "")}`) as [string, string, string, string];
    await conversation(a, bot1, app1, "2026-12-01T00:00:00Z");
    await conversation(a, bot1, app2, "2026-12-02T00:00:00Z");
    await conversation(a, bot2, app2, "2026-12-03T00:00:00Z");
    await conversation(b, bot2, app2, "2026-12-03T00:00:00Z");

    expect(await countConversations(admin, { by: "client", since, ids: [a, b, randomUUID()] })).toEqual({ [a]: 3, [b]: 1 });
    expect(await countConversations(admin, { by: "bot", since, ids: [bot1, bot2] })).toEqual({ [bot1]: 2, [bot2]: 2 });
    expect(await countConversations(admin, { by: "appearance", since, ids: [app1, app2] })).toEqual({ [app1]: 1, [app2]: 3 });
    // `botId` keeps the conversations of one bot: the appearances of a bot's page.
    expect(await countConversations(admin, { by: "appearance", since, botId: bot1, ids: [app1, app2] })).toEqual({ [app1]: 1, [app2]: 1 });
  });

  it("counts from the very instant of `since`, and leaves out older conversations and those with no message", async () => {
    const client = await newClient();
    const [bot, app] = [`id_${randomUUID().replaceAll("-", "")}`, `id_${randomUUID().replaceAll("-", "")}`];
    await conversation(client, bot, app, "2026-11-09T10:30:00.000Z");
    await conversation(client, bot, app, "2026-11-09T10:29:59.999Z");
    await conversation(client, bot, app, null);
    expect(await countConversations(admin, { by: "bot", since, ids: [bot] })).toEqual({ [bot]: 1 });
  });

  it("gives a client user only its own client's, whatever ids it names", async () => {
    const [a, b] = [await newClient(), await newClient()];
    const [bot, app] = [`id_${randomUUID().replaceAll("-", "")}`, `id_${randomUUID().replaceAll("-", "")}`];
    await conversation(a, bot, app, "2026-12-01T00:00:00Z");
    await conversation(b, bot, app, "2026-12-01T00:00:00Z");
    await conversation(b, bot, app, "2026-12-02T00:00:00Z");

    expect(await countConversations(asClient(a), { by: "client", since, ids: [a, b] })).toEqual({ [a]: 1 });
    expect(await countConversations(asClient(a), { by: "client", since })).toEqual({ [a]: 1 });
    expect(await countConversations(asClient(a), { by: "bot", since, ids: [bot] })).toEqual({ [bot]: 1 });
    expect(await countConversations(asClient(b), { by: "appearance", since })).toEqual({ [app]: 2 });
  });

  it("answers an id the scope cannot see, an unknown one and a malformed one the same: nothing", async () => {
    const [a, b] = [await newClient(), await newClient()];
    await conversation(b, `id_${randomUUID().replaceAll("-", "")}`, "app_x", "2026-12-01T00:00:00Z");
    const asA = asClient(a);
    const crossed = await countConversations(asA, { by: "client", since, ids: [b] });
    expect(crossed).toEqual({});
    expect(await countConversations(asA, { by: "client", since, ids: [randomUUID()] })).toEqual(crossed);
    expect(await countConversations(asA, { by: "client", since, ids: ["not-a-valid-id"] })).toEqual(crossed);
    expect(await countConversations(admin, { by: "bot", since, botId: "not a valid id!" })).toEqual(crossed);
    // A scope without a client id sees nothing, like a forged or corrupt one.
    expect(await countConversations({ kind: "client", userId: randomUUID(), clientId: "nope" }, { by: "client", since })).toEqual({});
  });

  it("refuses input that is not a date or names too many ids", async () => {
    await expect(countConversations(admin, { by: "bot", since: "2026-12-01" as unknown as Date })).rejects.toBeInstanceOf(InvalidInputError);
    await expect(countConversations(admin, { by: "bot", since, ids: Array.from({ length: 201 }, (_, i) => `id_${i}`) })).rejects.toBeInstanceOf(
      InvalidInputError,
    );
  });
});

const id = () => `id_${randomUUID().replaceAll("-", "")}`;

/** A conversation created at `createdAt` (a past instant) with one message of each given role at the given instants. */
async function created(clientId: string, botId: string, appearanceId: string, createdAt: string, messages: Array<["user" | "assistant", string]>): Promise<string> {
  const { conversationId } = await openSession({ clientId, botId, appearanceId, language: "es" }, db);
  const last = messages.map(([, at]) => at).toSorted().at(-1);
  await db
    .update(cnvConversations)
    .set({ createdAt: new Date(createdAt), ...(last === undefined ? {} : { lastMessageAt: new Date(last) }) })
    .where(eq(cnvConversations.id, conversationId));
  for (const [role, at] of messages) await db.insert(cnvMessages).values({ conversationId, role, text: "hola", at: new Date(at) });
  return conversationId;
}

const march = { since: new Date("2026-03-01T00:00:00.000Z"), until: new Date("2026-04-01T00:00:00.000Z") };

describe("countConversations by creation", () => {
  it("counts those created from `since` up to `until`, excluded, that have a visitor message", async () => {
    const client = await newClient();
    const [bot, app] = [id(), id()];
    await created(client, bot, app, "2026-03-01T00:00:00.000Z", [["user", "2026-03-01T00:00:01Z"]]);
    // Created in the last instant of March, with its messages in April: still March's.
    await created(client, bot, app, "2026-03-31T23:59:59.999Z", [["user", "2026-04-02T00:00:00Z"]]);
    await created(client, bot, app, "2026-04-01T00:00:00.000Z", [["user", "2026-04-01T00:00:00Z"]]);
    await created(client, bot, app, "2026-02-28T23:59:59.999Z", [["user", "2026-03-05T00:00:00Z"]]);
    // No visitor message: an assistant's alone, or none at all.
    await created(client, bot, app, "2026-03-10T00:00:00Z", [["assistant", "2026-03-10T00:00:00Z"]]);
    await created(client, bot, app, "2026-03-10T00:00:00Z", []);
    // Two visitor messages count once.
    await created(client, bot, app, "2026-03-11T00:00:00Z", [["user", "2026-03-11T00:00:00Z"], ["user", "2026-03-11T00:01:00Z"]]);

    expect(await countConversations(admin, { by: "bot", ...march, date: "created", ids: [bot] })).toEqual({ [bot]: 3 });
    expect(await countConversations(admin, { by: "client", ...march, date: "created", clientId: client })).toEqual({ [client]: 3 });
    // By the last message (the default) the April writer of March is April's, and the assistant-only one counts.
    expect(await countConversations(admin, { by: "bot", ...march, ids: [bot] })).toEqual({ [bot]: 4 });
  });

  it("keeps only the named client's conversations, and a client scope never leaves its own", async () => {
    const [a, b] = [await newClient(), await newClient()];
    const [botA, botB] = [id(), id()];
    await created(a, botA, id(), "2026-03-02T00:00:00Z", [["user", "2026-03-02T00:00:00Z"]]);
    await created(b, botB, id(), "2026-03-02T00:00:00Z", [["user", "2026-03-02T00:00:00Z"]]);
    const input = { by: "bot" as const, ...march, date: "created" as const };

    expect(await countConversations(admin, { ...input, clientId: a })).toEqual({ [botA]: 1 });
    expect(await countConversations(asClient(a), { ...input, clientId: a })).toEqual({ [botA]: 1 });
    expect(await countConversations(asClient(a), { ...input, clientId: b })).toEqual({});
    expect(await countConversations(admin, { ...input, clientId: "not-a-uuid" })).toEqual({});
  });
});

describe("countMessages", () => {
  it("counts visitor and assistant messages by their own date, grouped through their conversation", async () => {
    const client = await newClient();
    const [bot, app1, app2] = [id(), id(), id()];
    await created(client, bot, app1, "2026-03-31T23:00:00Z", [
      ["user", "2026-03-31T23:00:00Z"],
      ["assistant", "2026-03-31T23:59:59.999Z"],
      // The conversation is March's, these messages are April's.
      ["user", "2026-04-01T00:00:00.000Z"],
    ]);
    await created(client, bot, app2, "2026-02-01T00:00:00Z", [["user", "2026-02-28T23:59:59.999Z"], ["assistant", "2026-03-01T00:00:00.000Z"]]);

    expect(await countMessages(admin, { by: "appearance", ...march, botId: bot })).toEqual({ [app1]: 2, [app2]: 1 });
    expect(await countMessages(admin, { by: "bot", ...march, ids: [bot] })).toEqual({ [bot]: 3 });
    expect(await countMessages(admin, { by: "client", since: march.since, clientId: client })).toEqual({ [client]: 4 });
  });

  it("gives a client user only its own client's, and answers foreign, unknown and malformed ids the same", async () => {
    const [a, b] = [await newClient(), await newClient()];
    const [bot, app] = [id(), id()];
    await created(a, bot, app, "2026-03-02T00:00:00Z", [["user", "2026-03-02T00:00:00Z"]]);
    await created(b, bot, app, "2026-03-02T00:00:00Z", [["user", "2026-03-02T00:00:00Z"], ["assistant", "2026-03-02T00:00:01Z"]]);
    const asA = asClient(a);

    expect(await countMessages(asA, { by: "client", ...march, ids: [a, b] })).toEqual({ [a]: 1 });
    expect(await countMessages(asA, { by: "bot", ...march })).toEqual({ [bot]: 1 });
    expect(await countMessages(asClient(b), { by: "appearance", ...march, botId: bot })).toEqual({ [app]: 2 });
    for (const clientId of [b, randomUUID(), "nope"]) expect(await countMessages(asA, { by: "client", ...march, ids: [clientId] })).toEqual({});
    expect(await countMessages(admin, { by: "bot", ...march, botId: "not a valid id!" })).toEqual({});
    expect(await countMessages(admin, { by: "bot", ...march, ids: [] })).toEqual({});
    expect(await countMessages({ kind: "client", userId: randomUUID(), clientId: "nope" }, { by: "client", ...march })).toEqual({});
    await expect(countMessages(admin, { by: "bot", since: "2026-12-01" as unknown as Date })).rejects.toBeInstanceOf(InvalidInputError);
  });
});

/** A conversation of the bot with one call per entry: its tool, its instant and what it reported (null: nothing; "failed": an error). */
async function calls(clientId: string, botId: string, appearanceId: string, entries: Array<[string, string, number | null | "failed"]>, test = false) {
  const { conversationId } = await openSession({ clientId, botId, appearanceId, language: "es", test }, db);
  for (const [name, at, minutes] of entries) {
    const outcome = minutes === "failed" ? { status: "error" as const, code: "timeout" } : { status: "ok" as const, timeSavedMinutes: minutes };
    const turnId = randomUUID();
    await recordToolCall({ conversationId, turnId, name, durationMs: 1, ...outcome }, db);
    await db.update(cnvToolCalls).set({ at: new Date(at) }).where(eq(cnvToolCalls.turnId, turnId));
  }
}

describe("the minutes the tool calls saved", () => {
  it("adds up those reported from `since` up to `until`, excluded, by the date of the call and without the tests", async () => {
    const client = await newClient();
    const [bot, other, app] = [id(), id(), id()];
    await calls(client, bot, app, [
      ["send_docs", "2026-02-28T23:59:59.999Z", 100],
      ["send_docs", "2026-03-01T00:00:00.000Z", 5],
      ["send_docs", "2026-03-31T23:59:59.999Z", 0],
      ["check_stock", "2026-03-31T23:59:59.999Z", 7],
      ["check_stock", "2026-03-15T00:00:00Z", null],
      ["check_stock", "2026-03-15T00:00:00Z", "failed"],
      ["check_stock", "2026-04-01T00:00:00.000Z", 100],
      ["search_knowledge", "2026-03-15T00:00:00Z", null],
    ]);
    await calls(client, bot, app, [["send_docs", "2026-03-15T00:00:00Z", 100]], true);
    await calls(client, other, app, [["send_docs", "2026-03-15T00:00:00Z", 1]]);

    expect(await minutesSavedByTools(admin, { by: "client", ...march, clientId: client })).toEqual({ [client]: 13 });
    expect(await minutesSavedByTools(asClient(client), { by: "bot", ...march })).toEqual({ [bot]: 12, [other]: 1 });
    expect(await toolUses(admin, { botId: bot, ...march })).toEqual([
      { name: "check_stock", uses: 2, reported: 1, minutes: 7 },
      { name: "search_knowledge", uses: 1, reported: 0, minutes: 0 },
      { name: "send_docs", uses: 2, reported: 2, minutes: 5 },
    ]);
  });

  it("gives a client user nothing of another client, answered like an unknown and a malformed id, and never the tools", async () => {
    const [a, b] = [await newClient(), await newClient()];
    const [botA, botB] = [id(), id()];
    await calls(a, botA, id(), [["send_docs", "2026-03-15T00:00:00Z", 5]]);
    await calls(b, botB, id(), [["send_docs", "2026-03-15T00:00:00Z", 9]]);

    expect(await minutesSavedByTools(asClient(a), { by: "client", ...march })).toEqual({ [a]: 5 });
    for (const botId of [botB, id(), "not a valid id!"]) expect(await minutesSavedByTools(asClient(a), { by: "client", ...march, botId })).toEqual({});
    for (const clientId of [b, randomUUID(), "nope"]) expect(await minutesSavedByTools(asClient(a), { by: "client", ...march, clientId })).toEqual({});

    await expect(toolUses(asClient(a), { botId: botA, ...march })).rejects.toBeInstanceOf(ForbiddenError);
    for (const botId of [id(), "not a valid id!"]) expect(await toolUses(admin, { botId, ...march })).toEqual([]);
  });
});
