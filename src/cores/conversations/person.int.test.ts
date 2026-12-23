import { randomUUID } from "node:crypto";

import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createClient } from "@/cores/clients";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, type Scope } from "@/platform/domain";

import { erasePerson, exportPerson, findPerson } from "./index";
import { cnvConversations, cnvMessages, cnvToolCalls } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

const tag = () => randomUUID().slice(0, 8);
const newClient = async () => (await createClient(admin, { name: `Person ${tag()}` })).id;

type Turn = ["user" | "assistant", string];

/** A conversation with the messages in order, the last one `minutesAgo` minutes ago; no turns is a session that never got a message. */
async function conversation(clientId: string, turns: Turn[], { botId = `bot_${tag()}`, minutesAgo = 1 }: { botId?: string; minutesAgo?: number } = {}): Promise<string> {
  const rows = await db.execute<{ id: string }>(sql`
    insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, expires_at, last_message_at)
    values (${clientId}, ${botId}, 'app_person', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es', now() + interval '1 day',
      ${turns.length === 0 ? sql`null` : sql`now() - make_interval(mins => ${minutesAgo})`})
    returning id`);
  const id = (rows[0] as { id: string }).id;
  for (const [role, text] of turns) await db.execute(sql`insert into cnv_messages (conversation_id, role, text) values (${id}, ${role}, ${text})`);
  return id;
}

const idsOf = (search: { items: { id: string }[] }) => search.items.map((item) => item.id);
const exists = async (ids: string[]) => (await db.select({ id: cnvConversations.id }).from(cnvConversations).where(inArray(cnvConversations.id, ids))).length;

describe("findPerson", () => {
  it("finds an email as a case-insensitive part of a visitor message, and nothing from the assistant's", async () => {
    const clientId = await newClient();
    const email = `Ana.${tag()}@Example.COM`;
    const written = await conversation(clientId, [["user", `Mi correo es ${email.toLowerCase()}, gracias`], ["assistant", "Perfecto"]]);
    const shouted = await conversation(clientId, [["user", `escribidme a ${email.toUpperCase()}`]], { minutesAgo: 5 });
    await conversation(clientId, [["user", "hola"], ["assistant", `¿Es ${email} tu correo?`]]);

    const found = await findPerson(admin, { email });
    expect(idsOf(found)).toEqual([written, shouted]);
    expect(found.truncated).toBe(false);
    expect(found.items[0]).toMatchObject({ id: written, clientId, reasons: ["email"] });
    expect(found.items[0]?.startedAt).toBeInstanceOf(Date);
    expect(found.items[0]?.lastMessageAt).toBeInstanceOf(Date);
    // The whole address, not a piece of it: the local part alone is another address.
    expect(idsOf(await findPerson(admin, { email: `${email.split("@")[0]}@` }))).toEqual([]);
  });

  it("treats %, _ and the regular expression's characters in the email literally", async () => {
    const clientId = await newClient();
    const suffix = tag();
    const literal = await conversation(clientId, [["user", `mi correo: a_b%${suffix}@example.com`]]);
    await conversation(clientId, [["user", `mi correo: aXbYYY${suffix}@example.com`]]);
    expect(idsOf(await findPerson(admin, { email: `a_b%${suffix}@example.com` }))).toEqual([literal]);
    // A wildcard is not a wildcard, and a piece starting inside a longer local part is not that address.
    expect(idsOf(await findPerson(admin, { email: `%${suffix}@example.com` }))).toEqual([]);

    const dotted = await conversation(clientId, [["user", `escribe a an.a+${suffix}@x.com (gracias)`]]);
    await conversation(clientId, [["user", `escribe a anXa+${suffix}@x.com`]]);
    await conversation(clientId, [["user", `escribe a an.aa${suffix}@x.com`]]);
    expect(idsOf(await findPerson(admin, { email: `an.a+${suffix}@x.com` }))).toEqual([dotted]);
    // Characters that are regular expression syntax and a valid part of an address.
    const odd = await conversation(clientId, [["user", `mi correo es (o^o){${suffix}}|a@x.com`]]);
    expect(idsOf(await findPerson(admin, { email: `(o^o){${suffix}}|a@x.com` }))).toEqual([odd]);
  });

  it("finds an address only as a whole: not inside a longer local part or domain, but at the end of a sentence or between punctuation", async () => {
    const clientId = await newClient();
    const suffix = tag();
    const address = `ana${suffix}@x.com`;
    const found = new Set<string>();
    for (const text of [
      `mi correo es ${address}.`,
      `(${address})`,
      `${address}`,
      `Escríbeme: ${address.toUpperCase()}, gracias`,
      `mailto:${address}`,
      `<${address}>\nsaludos`,
      `${address}.\nOtra línea`,
    ]) found.add(await conversation(clientId, [["user", text]]));
    for (const text of [
      `el de juana${suffix}@x.com`,
      `${address}.mx`,
      `${address}m`,
      `x.${address}`,
      `other-${address}`,
      `${address}-old`,
      `+${address}`,
      `_${address}`,
      `${address}_x`,
    ]) await conversation(clientId, [["user", text]]);

    const result = await findPerson(admin, { email: address });
    expect(new Set(idsOf(result))).toEqual(found);
    expect(result.truncated).toBe(false);
  });

  it("finds an address written against text of a script without spaces, before, after or both", async () => {
    const clientId = await newClient();
    const suffix = tag();
    const address = `ana${suffix}@example.com`;
    const found = new Set<string>();
    for (const text of [
      `我的邮箱是${address}谢谢`,
      `メールは${address}です`,
      `我的邮箱是${address}`,
      `${address}입니다`,
      `${address}.谢谢`,
    ]) found.add(await conversation(clientId, [["user", text]]));
    // The address is still a longer one when Latin letters continue it.
    for (const text of [`我的邮箱是ju${address}谢谢`, `メールは${address}.mxです`]) await conversation(clientId, [["user", text]]);

    expect(new Set(idsOf(await findPerson(admin, { email: address })))).toEqual(found);
  });

  it("finds a phone by its digits whatever the separators, and only from 7 digits", async () => {
    const clientId = await newClient();
    const digits = `6${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}`;
    const spaced = await conversation(clientId, [["user", `llámame al +34 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`]]);
    const dashed = await conversation(clientId, [["user", `mi móvil (34) ${digits.slice(0, 3)}-${digits.slice(3, 6)}.${digits.slice(6)} .`]], { minutesAgo: 2 });
    await conversation(clientId, [["user", "mi pedido es el 12345678"], ["assistant", `el teléfono ${digits}`]]);

    expect(idsOf(await findPerson(admin, { phone: digits }))).toEqual([spaced, dashed]);
    expect(idsOf(await findPerson(admin, { phone: `+34 ${digits.slice(0, 3)} ${digits.slice(3)}` }))).toEqual([spaced, dashed]);
    expect(idsOf(await findPerson(admin, { phone: `+44 ${digits.slice(0, 3)} ${digits.slice(3)}` }))).toEqual([]);
    expect(idsOf(await findPerson(admin, { phone: `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` }))).toEqual([spaced, dashed]);
    for (const phone of ["123456", "12 34 56", "abc", "1".repeat(21)]) {
      expect(await findPerson(admin, { phone }).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    }
  });

  it("finds a phone written with typographic or invisible separators, but does not join digits that words keep apart", async () => {
    const clientId = await newClient();
    const digits = `6${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}`;
    const parts = [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6)];
    const written = new Set<string>();
    // No-break space, narrow no-break space, no-break hyphen, en dash, word joiner.
    for (const separator of ["\u00a0", "\u202f", "\u2011", "\u2013", "\u2060"]) {
      written.add(await conversation(clientId, [["user", `mi teléfono es ${parts.join(separator)}, gracias`]]));
    }
    await conversation(clientId, [["user", `pedido ${parts.join(" y ")}`]]);

    const found = await findPerson(admin, { phone: digits });
    expect(new Set(idsOf(found))).toEqual(written);
    expect(found.truncated).toBe(false);
  });

  it("finds by conversation id, also a session without messages, and says why each one matched", async () => {
    const clientId = await newClient();
    const email = `bea.${tag()}@example.com`;
    const both = await conversation(clientId, [["user", email]]);
    const empty = await conversation(clientId, []);

    expect(await findPerson(admin, { conversationId: empty })).toMatchObject({ items: [{ id: empty, reasons: ["id"], lastMessageAt: null }], truncated: false });
    const found = await findPerson(admin, { email, conversationId: both });
    expect(found.items).toHaveLength(1);
    expect(found.items[0]?.reasons).toEqual(["email", "id"]);
    expect((await findPerson(admin, { conversationId: randomUUID() })).items).toEqual([]);
  });

  it("finds other clients' conversations for the admin, and rejects an empty, malformed or client-scoped search", async () => {
    const clientId = await newClient();
    const email = `cris.${tag()}@example.com`;
    const id = await conversation(clientId, [["user", email]]);
    expect(idsOf(await findPerson(admin, { email }))).toEqual([id]);

    for (const input of [{}, { email: "ana\0@example.com" }, { phone: "600123456\0" }, { email: "no-at-sign" }, { email: "a@" }, { conversationId: "not-an-id" }, { email, extra: true }]) {
      expect(await findPerson(admin, input as never).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    }
    expect(await findPerson(asClient(clientId), { email }).catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
    expect(await findPerson(asClient(clientId), { conversationId: id }).catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
  });

  it("returns 200 conversations at most and says there are more", async () => {
    const clientId = await newClient();
    const email = `many.${tag()}@example.com`;
    await db.execute(sql`
      with made as (
        insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, expires_at, last_message_at)
        select ${clientId}, 'bot_many', 'app_person', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es', now() + interval '1 day', now() - make_interval(secs => n)
        from generate_series(1, 201) n returning id)
      insert into cnv_messages (conversation_id, role, text) select id, 'user', ${email} from made`);
    const found = await findPerson(admin, { email });
    expect(found.items).toHaveLength(200);
    expect(found.truncated).toBe(true);
    // Most recent first: the one that fell off was the oldest.
    expect(found.items.map((item) => item.lastMessageAt?.getTime() ?? 0)).toEqual(found.items.map((item) => item.lastMessageAt?.getTime() ?? 0).toSorted((a, b) => b - a));
  });

  it("returns what it found and truncated: true when a text search runs out of time", async () => {
    const clientId = await newClient();
    const byId = await conversation(clientId, [["user", "hola"]]);
    // Many messages for the digits search to chew through; the limit is lowered to 1 ms to force the cut.
    const heavy = await conversation(clientId, [["user", "hola"]]);
    await db.execute(sql`insert into cnv_messages (conversation_id, role, text) select ${heavy}, 'user', repeat('x', 200) || n from generate_series(1, 60000) n`);

    try {
      const cut = await findPerson(admin, { phone: "600123456", conversationId: byId }, { statementTimeoutMs: 1 });
      expect(cut.truncated).toBe(true);
      expect(idsOf(cut)).toEqual([byId]);
      expect(await findPerson(admin, { phone: "600123456" })).toEqual({ items: [], truncated: false });
    } finally {
      // The 60 000 rows must not stay for the tests of other files, whatever happened above.
      await db.delete(cnvConversations).where(inArray(cnvConversations.id, [heavy]));
    }
  });
});

describe("exportPerson", () => {
  it("returns the conversation with every message and tool call as recorded, and no tool output", async () => {
    const clientId = await newClient();
    const botId = `bot_${tag()}`;
    const id = await conversation(clientId, [["user", "hola, soy Ana"], ["assistant", "Hola Ana"], ["user", "gracias"]], { botId });
    const other = await conversation(clientId, [["user", "otra"]]);
    const turnId = randomUUID();
    await db.insert(cnvToolCalls).values([
      { conversationId: id, turnId, name: "search_knowledge", status: "ok", durationMs: 12, input: { query: "envíos" }, resultCount: 3, timeSavedMinutes: 5, at: new Date("2026-01-01T10:00:00Z") },
      { conversationId: id, turnId, name: "stock", status: "error", code: "http_503", durationMs: 40, input: { fields: ["sku"] }, at: new Date("2026-01-01T10:00:01Z") },
    ]);

    const [exported, ...rest] = await exportPerson(admin, [id, randomUUID(), id]);
    expect(rest).toEqual([]);
    expect(exported?.conversation).toMatchObject({ id, botId, clientId, appearanceId: "app_person", language: "es" });
    expect(exported?.messages.map(({ role, text, complete }) => [role, text, complete])).toEqual([
      ["user", "hola, soy Ana", true],
      ["assistant", "Hola Ana", true],
      ["user", "gracias", true],
    ]);
    // A call that reported no minutes, like every one older than the column, gives null.
    expect(exported?.toolCalls.map(({ at: _at, ...call }) => call)).toEqual([
      { name: "search_knowledge", status: "ok", code: null, durationMs: 12, input: { query: "envíos" }, resultCount: 3, timeSavedMinutes: 5 },
      { name: "stock", status: "error", code: "http_503", durationMs: 40, input: { fields: ["sku"] }, resultCount: null, timeSavedMinutes: null },
    ]);
    // Nothing but what is stored: no ids of rows, no token hash, no output of a tool.
    expect(Object.keys(exported?.toolCalls[0] ?? {}).toSorted()).toEqual(["at", "code", "durationMs", "input", "name", "resultCount", "status", "timeSavedMinutes"]);
    expect(Object.keys(exported?.conversation ?? {}).toSorted()).toEqual(["appearanceId", "botId", "clientId", "id", "language", "lastMessageAt", "startedAt"]);
    expect((await exportPerson(admin, [other]))[0]?.toolCalls).toEqual([]);
    expect(await exportPerson(admin, [])).toEqual([]);
  });

  it("refuses a client scope, more than 200 ids and a malformed id", async () => {
    const clientId = await newClient();
    expect(await exportPerson(asClient(clientId), []).catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
    expect(await exportPerson(admin, ["nope"]).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    expect(await exportPerson(admin, Array.from({ length: 201 }, () => randomUUID())).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
  });
});

describe("erasePerson", () => {
  it("deletes the conversations with their messages and tool calls, counts them, and is idempotent", async () => {
    const clientId = await newClient();
    const gone = await conversation(clientId, [["user", "uno"], ["assistant", "dos"]]);
    const alsoGone = await conversation(clientId, []);
    const stays = await conversation(clientId, [["user", "tres"]]);
    await db.insert(cnvToolCalls).values({ conversationId: gone, turnId: randomUUID(), name: "search_knowledge", status: "ok", durationMs: 1 });

    expect(await erasePerson(admin, [gone, alsoGone, randomUUID()])).toBe(2);
    expect(await exists([gone, alsoGone, stays])).toBe(1);
    expect(await db.select({ id: cnvMessages.id }).from(cnvMessages).where(inArray(cnvMessages.conversationId, [gone]))).toEqual([]);
    expect(await db.select({ id: cnvToolCalls.id }).from(cnvToolCalls).where(inArray(cnvToolCalls.conversationId, [gone]))).toEqual([]);
    expect(await erasePerson(admin, [gone, alsoGone])).toBe(0);
    expect(await erasePerson(admin, [])).toBe(0);
  });

  it("refuses a client scope without deleting, and a malformed id", async () => {
    const clientId = await newClient();
    const id = await conversation(clientId, [["user", "mío"]]);
    expect(await erasePerson(asClient(clientId), [id]).catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
    expect(await erasePerson(admin, [id, "nope"]).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    expect(await exists([id])).toBe(1);
  });
});
