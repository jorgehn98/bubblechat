import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";

import { forgetConversations, purgeOrphans, unansweredQuestions } from "./index";
import { newBot, newClient, newConversation, seedAnalysis, tag } from "./internal/test-kit";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

const numbered = (n: number) => `pregunta ${String(n).padStart(2, "0")}`;
const day = (offset: number) => new Date(Date.UTC(2026, 5, 10 + offset, 12));
const period = { from: day(0), to: day(10) };

async function newSubject() {
  return { clientId: await newClient(db), botId: tag() };
}

/** An analysis analysed inside the period, whose conversation last spoke on `day(asked)`. */
function ask(subject: { clientId: string; botId: string }, unanswered: string[], asked = 1, patch: Partial<Parameters<typeof seedAnalysis>[1]> = {}) {
  return seedAnalysis(db, { ...subject, analyzedAt: day(1), analyzedUntil: day(asked), unanswered, ...patch });
}

const list = (botId: string, scope: Scope = admin, limit?: number) => unansweredQuestions(scope, { botId, ...period, limit });
const counts = async (botId: string, scope: Scope = admin) => (await list(botId, scope)).map((row) => [row.question, row.conversations]);

describe("unansweredQuestions: grouping", () => {
  it("groups by text ignoring case, blanks, opening ¿ ¡ and closing punctuation", async () => {
    const bot = await newSubject();
    const variants = [
      "¿Hacéis envíos a Canarias?",
      "hacéis envíos a canarias",
      "  HACÉIS   ENVÍOS\ta\nCanarias  ",
      "¡¿ Hacéis envíos a Canarias ?!",
      "Hacéis envíos a Canarias...",
      "Hacéis envíos a Canarias…",
    ];
    for (const variant of variants) await ask(bot, [variant]);
    // Punctuation inside the text still tells two questions apart.
    await ask(bot, ["¿Hacéis envíos, a Canarias?"]);

    const rows = await list(bot.botId);
    expect(rows.map((row) => row.conversations)).toEqual([6, 1]);
    expect(rows[1]?.question).toBe("¿Hacéis envíos, a Canarias?");
  });

  it("groups with and without accents, and keeps ñ apart, wording it as someone really did", async () => {
    const bot = await newSubject();
    await ask(bot, ["que garantia tiene"], 1);
    // The accent typed as a separate mark (NFD) is the same too.
    await ask(bot, ["QUE GARANTI\u0301A TIENE"], 2);
    await ask(bot, ["¿Qué garantía tiene?"], 3);
    await ask(bot, ["¿Cuántos años?"], 4);
    await ask(bot, ["¿Cuántos anos?"], 5);
    expect(await counts(bot.botId)).toEqual([["¿Qué garantía tiene?", 3], ["¿Cuántos anos?", 1], ["¿Cuántos años?", 1]]);
  });

  it("keeps the symbols that end a question's words, which are not punctuation of the sentence", async () => {
    const bot = await newSubject();
    for (const question of ["¿Usáis C?", "¿Usáis C++?", "¿Usáis C#?", "¿Cobráis en €?", "¿Cobráis en $?"]) await ask(bot, [question]);
    expect((await list(bot.botId)).map((row) => row.conversations)).toEqual([1, 1, 1, 1, 1]);
  });

  it("leaves out a question that is only punctuation and blanks", async () => {
    const bot = await newSubject();
    await ask(bot, ["?", "¿¡ …!?", "¿Abrís hoy?"]);
    expect(await counts(bot.botId)).toEqual([["¿Abrís hoy?", 1]]);
  });

  it("counts a conversation once however many times its analysis names the question", async () => {
    const bot = await newSubject();
    await ask(bot, ["¿Abrís hoy?", "abrís hoy"]);
    await ask(bot, ["¿Abrís hoy?"]);
    expect((await list(bot.botId)).map((row) => row.conversations)).toEqual([2]);
  });

  it("words the question as the most recent conversation did, and points at it and at the question's place", async () => {
    const bot = await newSubject();
    await ask(bot, ["abrís hoy"], 2);
    const latest = await ask(bot, ["¿Tenéis parking?", "¿Abrís HOY?", "abrís hoy."], 5);
    await ask(bot, ["¿Abrís hoy?!"], 3);

    expect((await list(bot.botId))[0]).toEqual({ question: "¿Abrís HOY?", conversations: 3, lastAskedAt: day(5), conversationId: latest, index: 1 });
  });

  it("lists the most asked first, then the most recent, then by text", async () => {
    const bot = await newSubject();
    await ask(bot, ["delta"], 1);
    await ask(bot, ["delta"], 1);
    await ask(bot, ["charlie"], 5);
    await ask(bot, ["bravo"], 3);
    await ask(bot, ["alfa"], 3);
    expect(await counts(bot.botId)).toEqual([["delta", 2], ["charlie", 1], ["alfa", 1], ["bravo", 1]]);
  });

  it("returns at most 50, or the limit asked for, keeping the first ones", async () => {
    const bot = await newSubject();
    for (let first = 0; first < 55; first += 5) await ask(bot, Array.from({ length: 5 }, (_, i) => numbered(first + i)));
    await ask(bot, [numbered(54)]);

    const all = await list(bot.botId);
    expect(all).toHaveLength(50);
    expect(all[0]?.question).toBe(numbered(54));
    expect(all.at(-1)?.question).toBe(numbered(48));
    expect(await list(bot.botId, admin, 50)).toEqual(all);
    expect(await list(bot.botId, admin, 2)).toEqual(all.slice(0, 2));
    await expect(list(bot.botId, admin, 0)).rejects.toThrow(InvalidInputError);
    await expect(list(bot.botId, admin, 51)).rejects.toThrow(InvalidInputError);
  });
});

describe("unansweredQuestions: what counts", () => {
  it("takes the analyses analysed in the period (from included, to excluded), of that bot and that worked", async () => {
    const bot = await newSubject();
    // The range is on `analyzed_at`: the last message of all these is outside the period.
    await ask(bot, ["en el inicio"], -3, { analyzedAt: period.from });
    await ask(bot, ["antes"], 1, { analyzedAt: new Date(period.from.getTime() - 1) });
    await ask(bot, ["en el final"], 1, { analyzedAt: period.to });
    // A failed row holds no questions (the table's CHECK), whatever the run read.
    await ask(bot, ["fallido"], 1, { status: "failed" });
    await ask({ clientId: bot.clientId, botId: tag() }, ["de otro bot"]);

    expect(await counts(bot.botId)).toEqual([["en el inicio", 1]]);
  });

  it("stops counting a conversation once its analysis is forgotten or swept away", async () => {
    const clientId = await newClient(db);
    const botId = await newBot(db, clientId);
    const seeded = async () => ask({ clientId, botId }, ["¿Abrís hoy?"], 1, { conversationId: await newConversation(db, { clientId, botId }) });
    const [forgotten, purged] = [await seeded(), await seeded(), await seeded()];
    expect(await counts(botId)).toEqual([["¿Abrís hoy?", 3]]);

    await forgetConversations([forgotten]);
    expect(await counts(botId)).toEqual([["¿Abrís hoy?", 2]]);

    // Gone by retention: it still counts until the sweep of the orphans.
    await db.execute(sql`delete from cnv_conversations where id = ${purged}`);
    expect(await counts(botId)).toEqual([["¿Abrís hoy?", 2]]);
    await purgeOrphans();
    expect(await counts(botId)).toEqual([["¿Abrís hoy?", 1]]);
  });
});

describe("unansweredQuestions: scope", () => {
  it("gives a client user its own client's bots only, and answers another's, an unknown one and a malformed id with nothing", async () => {
    const [a, b] = [await newSubject(), await newSubject()];
    await ask(a, ["de a"]);
    await ask(b, ["de b"]);
    // The same bot id under another client: the client filter alone has to keep it out.
    await ask({ clientId: b.clientId, botId: a.botId }, ["de b en el bot de a"]);

    expect(await counts(a.botId, asClient(a.clientId))).toEqual([["de a", 1]]);
    expect(await list(b.botId, asClient(a.clientId))).toEqual([]);
    expect(await list(tag(), asClient(a.clientId))).toEqual([]);
    expect(await list("not a bot id!", asClient(a.clientId))).toEqual([]);
    expect(await list("not a bot id!")).toEqual([]);
    expect(await list(a.botId, asClient("nope"))).toEqual([]);

    expect(await counts(b.botId)).toEqual([["de b", 1]]);
    expect((await list(a.botId)).map((row) => row.question).toSorted()).toEqual(["de a", "de b en el bot de a"]);
  });
});
