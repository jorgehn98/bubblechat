import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, type Scope } from "@/platform/domain";

import { botMetrics, botTimeSaved, clientMetrics, type Figures } from ".";

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

beforeAll(() => runMigrations(url));
afterAll(() => closeDb());

const month = "2026-03-01";

async function newClient(): Promise<string> {
  const id = randomUUID();
  await getDb().execute(sql`insert into cli_clients (id, name) values (${id}, ${`metrics-${id}`})`);
  return id;
}

async function newBot(clientId: string): Promise<string> {
  const rows = await getDb().execute<{ id: string }>(
    sql`insert into bot_bots (client_id, name, system_prompt, model) values (${clientId}, 'bot', 'prompt', 'openai/gpt-5.5') returning id`,
  );
  return (rows[0] as { id: string }).id;
}

interface Side {
  clientId: string;
  botId: string;
  appearanceId: string;
}

async function conversation(side: Side, createdAt: string, messages: Array<["user" | "assistant", string]>): Promise<string> {
  const rows = await getDb().execute<{ id: string }>(sql`
    insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, created_at, expires_at, last_message_at)
    values (${side.clientId}, ${side.botId}, ${side.appearanceId}, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es',
      ${createdAt}, ${createdAt}::timestamptz + interval '1 day', ${messages.at(-1)?.[1] ?? null})
    returning id`);
  const id = (rows[0] as { id: string }).id;
  for (const [role, at] of messages) await getDb().execute(sql`insert into cnv_messages (conversation_id, role, text, at) values (${id}, ${role}, 'hola', ${at})`);
  return id;
}

const lead = (side: Side, conversationId: string, createdAt: string) =>
  getDb().execute(sql`
    insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, created_at)
    values (${side.botId}, ${side.clientId}, ${conversationId}, ${side.appearanceId}, 'es', '{"email":"ana@example.test"}'::jsonb, 'ana@example.test', ${createdAt})`);

const toolCall = (conversationId: string, at: string, minutes: number) =>
  getDb().execute(sql`
    insert into cnv_tool_calls (conversation_id, turn_id, name, status, duration_ms, time_saved_minutes, at)
    values (${conversationId}, gen_random_uuid(), 'send_docs', 'ok', 1, ${minutes}, ${at})`);

const rating = (conversationId: string, at: string, value: "positive" | "negative") =>
  getDb().execute(sql`
    insert into cnv_messages (conversation_id, role, text, feedback, feedback_at)
    values (${conversationId}, 'assistant', 'hola', ${value}, ${at})`);

const call = (side: Side, at: string, input: number | null, appearanceId: string | null = side.appearanceId, purpose = "chat") =>
  getDb().execute(sql`
    insert into mdl_calls (turn_id, step, at, client_id, bot_id, appearance_id, purpose, key_mode, model_requested, input_tokens, output_tokens, outcome, cost_state)
    values (${randomUUID()}, 0, ${at}, ${side.clientId}, ${side.botId}, ${appearanceId}, ${purpose}, 'client', 'openai/gpt-5.5', ${input}, ${input === null ? null : input * 2}, 'completed', 'unavailable')`);

const analysis = (side: Side, analyzedAt: string, resolution: "resolved" | "unresolved" | "unclear") =>
  getDb().execute(sql`
    insert into ana_analyses (conversation_id, client_id, bot_id, appearance_id, analyzed_until, analyzed_at, status, summary_es, summary_en, intent, sentiment, resolution, model)
    values (gen_random_uuid(), ${side.clientId}, ${side.botId}, ${side.appearanceId}, ${analyzedAt}, ${analyzedAt}, 'done', 'resumen', 'summary', 'price', 'neutral', ${resolution}, 'vendor/model')`);

const figures = (conversations: number, messages: number, contacts: number, input: number): Figures => ({
  conversations,
  messages,
  contacts,
  inputTokens: input,
  outputTokens: input * 2,
});

const empty = {
  totals: figures(0, 0, 0, 0),
  timeSavedMinutes: 0,
  feedback: { positive: 0, negative: 0 },
  byAppearance: {},
  insights: {
    analyzed: 0,
    resolved: 0,
    unresolved: 0,
    unclear: 0,
    resolvedPercent: null,
    sentiment: { negative: 0, neutral: 0, positive: 0 },
    sentimentMean: null,
    topIntents: [],
    flagged: 0,
    withUnanswered: 0,
  },
};

/** Client A with two bots (the first with two appearances) and client B with one, with activity around the edges of March 2026. */
async function seed() {
  const [a, b] = [await newClient(), await newClient()];
  const first: Side = { clientId: a, botId: await newBot(a), appearanceId: randomUUID() };
  const other: Side = { ...first, appearanceId: randomUUID() };
  const second: Side = { clientId: a, botId: await newBot(a), appearanceId: randomUUID() };
  const foreign: Side = { clientId: b, botId: await newBot(b), appearanceId: randomUUID() };

  // Created in the last second of the month, with one message in it and two in April.
  const edge = await conversation(first, "2026-03-31T23:59:59Z", [
    ["user", "2026-03-31T23:59:59Z"],
    ["assistant", "2026-04-01T00:00:00Z"],
    ["user", "2026-04-01T00:00:01Z"],
  ]);
  // Created at the first instant of April: not a March conversation.
  await conversation(first, "2026-04-01T00:00:00Z", [["user", "2026-04-01T00:00:00Z"]]);
  // Created in February and still written to in March: its March message counts, the conversation does not.
  await conversation(other, "2026-02-28T23:59:59Z", [["user", "2026-02-28T23:59:59Z"], ["assistant", "2026-03-01T00:00:00Z"]]);
  await conversation(other, "2026-03-01T00:00:00Z", [["user", "2026-03-01T00:00:00Z"], ["assistant", "2026-03-01T00:00:01Z"]]);
  // A conversation with no visitor message is not counted.
  await conversation(second, "2026-03-05T00:00:00Z", [["assistant", "2026-03-05T00:00:00Z"]]);
  await lead(first, edge, "2026-03-31T23:59:59Z");
  await lead(second, randomUUID(), "2026-04-01T00:00:00Z");
  await call(first, "2026-03-10T00:00:00Z", 10);
  await call(other, "2026-03-10T00:00:00Z", 100);
  await call(second, "2026-03-01T00:00:00Z", 1000, null, "embedding");
  await call(first, "2026-04-01T00:00:00Z", 5000);
  await analysis(first, "2026-03-02T00:00:00Z", "resolved");
  await analysis(second, "2026-03-31T23:59:59Z", "unresolved");
  await analysis(first, "2026-04-01T00:00:00Z", "unclear");

  const theirs = await conversation(foreign, "2026-03-10T00:00:00Z", [["user", "2026-03-10T00:00:00Z"]]);
  await lead(foreign, theirs, "2026-03-10T00:00:00Z");
  await call(foreign, "2026-03-10T00:00:00Z", 7);
  await analysis(foreign, "2026-03-10T00:00:00Z", "unclear");
  return { a, b, first, other, second, foreign };
}

describe("metrics", () => {
  it("composes a client's month in total, per bot and per appearance, with the UTC edges of the month", async () => {
    const { a, first, other, second } = await seed();
    const result = await clientMetrics(asClient(a), { clientId: a, month });

    expect(result.month).toBe(month);
    expect(result.totals).toEqual(figures(2, 5, 1, 1110));
    expect(result.byBot).toEqual({ [first.botId]: figures(2, 4, 1, 110), [second.botId]: figures(0, 1, 0, 1000) });
    expect(result.byAppearance).toEqual({
      [first.appearanceId]: figures(1, 1, 1, 10),
      [other.appearanceId]: figures(1, 3, 0, 100),
      [second.appearanceId]: figures(0, 1, 0, 0),
      // The embedding has no appearance.
      "": figures(0, 0, 0, 1000),
    });
    expect(result.insights).toMatchObject({ analyzed: 2, resolved: 1, unresolved: 1, unclear: 0, resolvedPercent: 50 });
    expect(await clientMetrics(admin, { clientId: a, month })).toEqual(result);
  });

  it("composes a bot's month, and leaves the other bots of its client out", async () => {
    const { a, first, other, second } = await seed();
    const result = await botMetrics(asClient(a), { botId: first.botId, month });
    expect(result.totals).toEqual(figures(2, 4, 1, 110));
    expect(result.byAppearance).toEqual({ [first.appearanceId]: figures(1, 1, 1, 10), [other.appearanceId]: figures(1, 3, 0, 100) });
    expect(result.insights).toMatchObject({ analyzed: 1, resolved: 1 });
    expect((await botMetrics(admin, { botId: second.botId, month })).totals).toEqual(figures(0, 1, 0, 1000));
  });

  it("adds the minutes of the calls of the month, by their own date, and of its contacts, and gives their sources to the admin alone", async () => {
    const { a, b, first, second, foreign } = await seed();
    // A conversation of February: its call of March counts in March, and the one of April in April.
    const old = await conversation(first, "2026-02-20T00:00:00Z", [["user", "2026-02-20T00:00:00Z"]]);
    await toolCall(old, "2026-02-28T23:59:59Z", 100);
    await toolCall(old, "2026-03-01T00:00:00Z", 5);
    await toolCall(old, "2026-04-01T00:00:00Z", 200);
    await toolCall(await conversation(second, "2026-03-02T00:00:00Z", []), "2026-03-02T00:00:00Z", 3);
    await toolCall(await conversation(foreign, "2026-03-02T00:00:00Z", []), "2026-03-02T00:00:00Z", 90);
    // The only lead of the first bot is of March, and the one of the second of April.
    await getDb().execute(sql`update led_leads set delivered_revision = 1, time_saved_minutes = 10 where client_id = ${a}`);

    const asA = asClient(a);
    expect((await clientMetrics(asA, { clientId: a, month })).timeSavedMinutes).toBe(18);
    expect((await botMetrics(asA, { botId: first.botId, month })).timeSavedMinutes).toBe(15);
    expect((await botMetrics(asA, { botId: second.botId, month })).timeSavedMinutes).toBe(3);
    expect((await botMetrics(asA, { botId: first.botId, month: "2026-04-01" })).timeSavedMinutes).toBe(200);
    expect((await clientMetrics(asA, { clientId: b, month })).timeSavedMinutes).toBe(0);
    expect((await botMetrics(asA, { botId: foreign.botId, month })).timeSavedMinutes).toBe(0);
    expect((await botMetrics(admin, { botId: foreign.botId, month })).timeSavedMinutes).toBe(90);

    expect(await botTimeSaved(admin, { botId: first.botId, month })).toEqual({
      tools: [{ name: "send_docs", uses: 1, reported: 1, minutes: 5 }],
      contacts: { uses: 1, reported: 1, minutes: 10 },
    });
    await expect(botTimeSaved(asA, { botId: first.botId, month })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("gives a client user nothing of another client, answered like an unknown and a malformed id, even beside its own", async () => {
    const { a, b, first, foreign } = await seed();
    const asA = asClient(a);
    // One own id and one foreign id in the same round of calls.
    const [own, crossed] = await Promise.all([clientMetrics(asA, { clientId: a, month }), clientMetrics(asA, { clientId: b, month })]);
    expect(own.totals).toEqual(figures(2, 5, 1, 1110));
    expect(JSON.stringify(own)).not.toContain(foreign.botId);
    expect(JSON.stringify(own)).not.toContain(foreign.appearanceId);
    expect(crossed).toEqual({ month, byBot: {}, ...empty });
    for (const clientId of [randomUUID(), "not-a-valid-id", "not an id!"]) expect(await clientMetrics(asA, { clientId, month })).toEqual(crossed);

    const [ownBot, foreignBot] = await Promise.all([botMetrics(asA, { botId: first.botId, month }), botMetrics(asA, { botId: foreign.botId, month })]);
    expect(ownBot.totals.conversations).toBe(2);
    for (const botId of [randomUUID(), "not-a-valid-id", "not an id!"]) expect(await botMetrics(asA, { botId, month })).toEqual(foreignBot);
    expect(foreignBot.totals).toEqual(empty.totals);
    // The data was there: its owner and the admin see it.
    expect((await botMetrics(admin, { botId: foreign.botId, month })).totals).toEqual(figures(1, 1, 1, 7));
    expect((await clientMetrics(asClient(b), { clientId: b, month })).totals).toEqual(figures(1, 1, 1, 7));
  });

  it("answers an own id written in uppercase like the lowercase one, in every figure", async () => {
    const { a, first } = await seed();
    const asA = asClient(a);
    expect(await clientMetrics(asA, { clientId: a.toUpperCase(), month })).toEqual(await clientMetrics(asA, { clientId: a, month }));
    expect(await botMetrics(asA, { botId: first.botId.toUpperCase(), month })).toEqual(await botMetrics(asA, { botId: first.botId, month }));
  });

  it("leaves out a group with nothing to show, such as the one of a call that used no tokens", async () => {
    const clientId = await newClient();
    const side: Side = { clientId, botId: await newBot(clientId), appearanceId: randomUUID() };
    // A failed embedding: recorded, with no appearance and no tokens.
    await call(side, "2026-03-10T00:00:00Z", null, null, "embedding");
    const result = await clientMetrics(admin, { clientId, month });
    expect(result.byAppearance).toEqual({});
    expect(result.byBot).toEqual({});
    expect(result.totals).toEqual(figures(0, 0, 0, 0));
  });

  it("puts the last second of December and the first of January in their own years", async () => {
    const clientId = await newClient();
    const side: Side = { clientId, botId: await newBot(clientId), appearanceId: randomUUID() };
    const december = await conversation(side, "2026-12-31T23:59:59Z", [["user", "2026-12-31T23:59:59Z"]]);
    const january = await conversation(side, "2027-01-01T00:00:00Z", [["user", "2027-01-01T00:00:00Z"], ["assistant", "2027-01-01T00:00:01Z"]]);
    await lead(side, december, "2026-12-31T23:59:59Z");
    await lead(side, january, "2027-01-01T00:00:00Z");
    await call(side, "2026-12-31T23:59:59Z", 3);
    await call(side, "2027-01-01T00:00:00Z", 40);

    expect((await botMetrics(admin, { botId: side.botId, month: "2026-12-01" })).totals).toEqual(figures(1, 1, 1, 3));
    expect((await botMetrics(admin, { botId: side.botId, month: "2027-01-01" })).totals).toEqual(figures(1, 2, 1, 40));
  });

  it("counts answer ratings by feedback_at, leaves test conversations out, respects scope and follows changes", async () => {
    const clientId = await newClient();
    const botId = await newBot(clientId);
    const otherBotId = await newBot(clientId);
    const side: Side = { clientId, botId, appearanceId: randomUUID() };
    const otherSide: Side = { clientId, botId: otherBotId, appearanceId: randomUUID() };
    const foreignClient = await newClient();
    const foreignSide: Side = { clientId: foreignClient, botId: await newBot(foreignClient), appearanceId: randomUUID() };
    const march = await conversation(side, "2026-03-10T00:00:00Z", [["user", "2026-03-10T00:00:00Z"]]);
    await rating(march, "2026-03-01T00:00:00Z", "positive");
    await rating(march, "2026-03-31T23:59:59Z", "negative");
    const april = await conversation(side, "2026-03-10T00:00:00Z", [["user", "2026-03-10T00:00:00Z"]]);
    await rating(april, "2026-04-01T00:00:00Z", "positive");
    const testConversation = await conversation(side, "2026-03-10T00:00:00Z", [["user", "2026-03-10T00:00:00Z"]]);
    await rating(testConversation, "2026-03-15T00:00:00Z", "negative");
    await getDb().execute(sql`update cnv_conversations set test = true where id = ${testConversation}`);
    const otherMarch = await conversation(otherSide, "2026-03-10T00:00:00Z", [["user", "2026-03-10T00:00:00Z"]]);
    await rating(otherMarch, "2026-03-20T00:00:00Z", "positive");
    const foreignMarch = await conversation(foreignSide, "2026-03-10T00:00:00Z", [["user", "2026-03-10T00:00:00Z"]]);
    await rating(foreignMarch, "2026-03-20T00:00:00Z", "positive");

    const botResult = await botMetrics(admin, { botId, month });
    expect(botResult.feedback).toEqual({ positive: 1, negative: 1 });
    expect((await botMetrics(asClient(clientId), { botId, month })).feedback).toEqual({ positive: 1, negative: 1 });
    expect((await clientMetrics(admin, { clientId, month })).feedback).toEqual({ positive: 2, negative: 1 });
    expect((await clientMetrics(asClient(clientId), { clientId, month })).feedback).toEqual({ positive: 2, negative: 1 });
    expect((await botMetrics(admin, { botId: foreignSide.botId, month })).feedback).toEqual({ positive: 1, negative: 0 });
    const foreignAsA = await botMetrics(asClient(clientId), { botId: foreignSide.botId, month });
    expect(foreignAsA.feedback).toEqual({ positive: 0, negative: 0 });
    expect(foreignAsA.totals).toEqual(figures(0, 0, 0, 0));
    expect((await botMetrics(admin, { botId, month: "2026-04-01" })).feedback).toEqual({ positive: 1, negative: 0 });

    // Changing a rating moves it in the month; removing it makes it disappear.
    await getDb().execute(sql`update cnv_messages set feedback = 'negative', feedback_at = '2026-03-02T00:00:00Z' where conversation_id = ${march} and feedback = 'positive'`);
    expect((await botMetrics(admin, { botId, month })).feedback).toEqual({ positive: 0, negative: 2 });
    await getDb().execute(sql`update cnv_messages set feedback = null, feedback_at = null where conversation_id = ${march} and feedback = 'negative'`);
    expect((await botMetrics(admin, { botId, month })).feedback).toEqual({ positive: 0, negative: 0 });
  });

  it("refuses a month that is not the first day of one", async () => {
    for (const wrong of ["2026-03-02", "2026-13-01", "2026-03", ""]) {
      await expect(clientMetrics(admin, { clientId: randomUUID(), month: wrong })).rejects.toBeInstanceOf(InvalidInputError);
      await expect(botMetrics(admin, { botId: randomUUID(), month: wrong })).rejects.toBeInstanceOf(InvalidInputError);
    }
  });
});
