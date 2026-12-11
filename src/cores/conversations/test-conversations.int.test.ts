import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import {
  appendAssistantMessage,
  appendVisitorMessage,
  authenticate,
  countConversations,
  countMessages,
  idleForAnalysis,
  listConversations,
  openSession,
  transcript,
} from "./index";
import { cnvConversations } from "./schema";

// The conversations of the panel's «Probar» view (CNV-D18): listed with their flag, never counted nor analysed.

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

const admin: Scope = { kind: "admin", userId: randomUUID() };
const tag = () => `id_${randomUUID().replaceAll("-", "")}`;

async function newClient(): Promise<string> {
  const id = randomUUID();
  await db.execute(sql`insert into cli_clients (id, name) values (${id}, ${`test-flag-${id}`})`);
  return id;
}

/** A conversation with a question and its answer, idle for an hour; `test` as the panel opens it. */
async function conversation(clientId: string, botId: string, appearanceId: string, test: boolean): Promise<{ id: string; token: string }> {
  const { conversationId, token } = await openSession({ clientId, botId, appearanceId, language: "es", test }, db);
  await appendVisitorMessage({ conversationId, text: "¿Abrís el domingo?" }, db);
  await appendAssistantMessage({ conversationId, text: "Sí, de 10 a 14.", complete: true }, db);
  await db.update(cnvConversations).set({ lastMessageAt: sql`now() - interval '60 minutes'` }).where(eq(cnvConversations.id, conversationId));
  return { id: conversationId, token };
}

describe("test conversations", () => {
  it("are a visitor's by default, and the session of one says it is a test", async () => {
    const client = await newClient();
    const [bot, app] = [tag(), tag()];
    const visitor = await conversation(client, bot, app, false);
    const test = await conversation(client, bot, app, true);
    expect(await authenticate({ token: visitor.token }, db)).toMatchObject({ conversationId: visitor.id, test: false });
    expect(await authenticate({ token: test.token }, db)).toMatchObject({ conversationId: test.id, test: true });
    const { conversationId } = await openSession({ clientId: client, botId: bot, appearanceId: app, language: "es" }, db);
    expect((await db.select({ test: cnvConversations.test }).from(cnvConversations).where(eq(cnvConversations.id, conversationId)))[0]?.test).toBe(false);
  });

  it("are listed and shown with their flag", async () => {
    const client = await newClient();
    const [bot, app] = [tag(), tag()];
    const visitor = await conversation(client, bot, app, false);
    const test = await conversation(client, bot, app, true);
    const page = await listConversations({ kind: "client", userId: randomUUID(), clientId: client }, { botId: bot, limit: 10 });
    expect(page.total).toBe(2);
    expect(Object.fromEntries(page.items.map((item) => [item.id, item.test]))).toEqual({ [visitor.id]: false, [test.id]: true });
    expect((await transcript(admin, test.id))?.conversation.test).toBe(true);
  });

  it("never count in the figures of the panel, by last message or by creation, nor their messages", async () => {
    const client = await newClient();
    const [bot, app] = [tag(), tag()];
    await conversation(client, bot, app, false);
    await conversation(client, bot, app, true);
    await conversation(client, bot, app, true);
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    expect(await countConversations(admin, { by: "bot", since, ids: [bot] })).toEqual({ [bot]: 1 });
    expect(await countConversations(admin, { by: "client", since, clientId: client, date: "created" })).toEqual({ [client]: 1 });
    expect(await countMessages(admin, { by: "appearance", since, botId: bot })).toEqual({ [app]: 2 });
  });

  it("are never handed to the analysis", async () => {
    const client = await newClient();
    const bot = tag();
    const visitor = await conversation(client, bot, tag(), false);
    await conversation(client, bot, tag(), true);
    const idle = await idleForAnalysis({ idleMinutes: 30, since: new Date(Date.now() - 24 * 3600 * 1000), limit: 100, analyzed: [], maxRuns: 3 });
    expect(idle.filter((row) => row.botId === bot).map((row) => row.id)).toEqual([visitor.id]);
  });
});