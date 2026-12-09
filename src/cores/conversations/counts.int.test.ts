import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";

import { countConversations, openSession } from "./index";
import { cnvConversations } from "./schema";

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