import { createHash, randomBytes, randomUUID } from "node:crypto";

import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createDb, type Db } from "@/platform/db/client";
import { safeErrorCode } from "@/platform/db/errors";
import { runMigrations } from "@/platform/db/migrate";
import { InvalidRecordError } from "@/platform/events";

import {
  acceptSend,
  appendAssistantMessage,
  appendVisitorMessage,
  authenticate,
  contactNoticeShown,
  ConversationsStoreError,
  conversationMessages,
  history,
  InvalidMessageError,
  markContactNotice,
  openSession,
  sendState,
  setSessionExpiry,
} from "./index";
import { cnvBotSettings, cnvConversations, cnvMessages } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
// A second pool: what it reads was committed, not merely written in a transaction still open.
const observer = createDb(url, { max: 1 });

beforeAll(async () => {
  await runMigrations(url);
});

afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await observer.$client.end({ timeout: 5 });
});

let seq = 0;

/** Inserts a client row: conversations reference cli_clients. */
async function newClient(): Promise<string> {
  const id = randomUUID();
  await db.execute(sql`insert into cli_clients (id, name) values (${id}, ${`conversations-${id}`})`);
  return id;
}

async function open(overrides: { appearanceId?: string; botId?: string; clientId?: string } = {}) {
  seq += 1;
  const ids = { clientId: overrides.clientId ?? (await newClient()), botId: overrides.botId ?? `bot_${seq}`, appearanceId: overrides.appearanceId ?? `app_${seq}` };
  const session = await openSession({ ...ids, language: "es" }, db);
  return { ...ids, ...session };
}

const conversationRow = async (id: string) =>
  (await db.select().from(cnvConversations).where(eq(cnvConversations.id, id)))[0];

const messageRows = (conversationId: string) =>
  db.select().from(cnvMessages).where(eq(cnvMessages.conversationId, conversationId)).orderBy(asc(cnvMessages.id));

async function seeded(count: number) {
  const { conversationId } = await open();
  for (let i = 0; i < count; i++) {
    // Ten characters each: m00…, a01…, alternating roles.
    const text = `${i % 2 === 0 ? "m" : "a"}${String(i).padStart(2, "0")}${"_".repeat(7)}`;
    if (i % 2 === 0) await appendVisitorMessage({ conversationId, text }, db);
    else await appendAssistantMessage({ conversationId, text, complete: true }, db);
  }
  return conversationId;
}

const texts = (messages: { text: string }[]) => messages.map(({ text }) => text.slice(0, 3));

/** The SQLSTATE a write fails with, or "ok". */
const sqlState = (write: PromiseLike<unknown>) =>
  Promise.resolve(write).then(
    () => "ok",
    (error: unknown) => safeErrorCode(error),
  );

describe("openSession", () => {
  it("stores the sha256 of the token, never the token, and expires 24 hours after opening", async () => {
    const session = await open();
    expect(session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const row = await conversationRow(session.conversationId);
    expect(row).toMatchObject({ clientId: session.clientId, botId: session.botId, appearanceId: session.appearanceId, language: "es", lastMessageAt: null });
    expect(row?.tokenHash).toBe(createHash("sha256").update(session.token).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(session.token);
    expect(row?.expiresAt.getTime()).toBe(session.expiresAt.getTime());
    expect(session.expiresAt.getTime() - (row?.createdAt.getTime() ?? 0)).toBe(24 * 3_600_000);
  });

  it("issues a different token for every session", async () => {
    const [a, b] = [await open(), await open()];
    expect(a.token).not.toBe(b.token);
    expect(a.conversationId).not.toBe(b.conversationId);
  });

  it.each([
    ["a language that is not a tag", { language: "Español" }],
    ["a free-text client id", { clientId: "Ana García" }],
    ["an identifier that is not a client id", { clientId: "cli_x" }],
  ])("rejects %s", async (_, change) => {
    await expect(openSession({ clientId: randomUUID(), botId: "bot_x", appearanceId: "app_x", language: "es", ...change }, db)).rejects.toThrow(
      InvalidRecordError,
    );
  });
});

describe("setSessionExpiry", () => {
  it("sets a fixed expiry from created_at: 30 days on, 24 hours off, and repeating never slides it", async () => {
    const session = await open();
    const createdAt = (await conversationRow(session.conversationId))!.createdAt.getTime();

    const extended = await setSessionExpiry({ conversationId: session.conversationId, ttlHours: 720 }, db);
    expect(extended?.getTime()).toBe(createdAt + 720 * 3_600_000);
    expect((await authenticate({ token: session.token }, db))?.expiresAt.getTime()).toBe(extended?.getTime());
    expect((await setSessionExpiry({ conversationId: session.conversationId, ttlHours: 720 }, db))?.getTime()).toBe(extended?.getTime());

    const shortened = await setSessionExpiry({ conversationId: session.conversationId, ttlHours: 24 }, db);
    expect(shortened?.getTime()).toBe(createdAt + 24 * 3_600_000);
    expect((await setSessionExpiry({ conversationId: session.conversationId, ttlHours: 720 }, db))?.getTime()).toBe(extended?.getTime());
  });

  it("expires the session at once when shortening puts the 24-hour expiry in the past", async () => {
    const session = await open();
    await setSessionExpiry({ conversationId: session.conversationId, ttlHours: 720 }, db);
    await db.update(cnvConversations).set({ createdAt: sql`now() - interval '25 hours'` }).where(eq(cnvConversations.id, session.conversationId));

    const shortened = await setSessionExpiry({ conversationId: session.conversationId, ttlHours: 24 }, db);
    expect(shortened?.getTime()).toBeLessThan(Date.now());
    expect(await authenticate({ token: session.token }, db)).toBeNull();
    // An expired session can only be shortened; a late lengthening must not revive it.
    expect(await setSessionExpiry({ conversationId: session.conversationId, ttlHours: 720 }, db)).toBeNull();
    expect(await authenticate({ token: session.token }, db)).toBeNull();
  });

  it("returns null for an unknown or malformed conversation and rejects a ttl outside 1..720 hours", async () => {
    const session = await open();
    expect(await setSessionExpiry({ conversationId: randomUUID(), ttlHours: 24 }, db)).toBeNull();
    expect(await setSessionExpiry({ conversationId: "not-a-uuid", ttlHours: 24 }, db)).toBeNull();
    await expect(setSessionExpiry({ conversationId: session.conversationId, ttlHours: 0 }, db)).rejects.toThrow(InvalidRecordError);
    await expect(setSessionExpiry({ conversationId: session.conversationId, ttlHours: 721 }, db)).rejects.toThrow(InvalidRecordError);
  });
});

describe("authenticate", () => {
  it("returns the session of a valid token, also when the expected appearance and bot match", async () => {
    const session = await open();
    const info = {
      conversationId: session.conversationId,
      clientId: session.clientId,
      botId: session.botId,
      appearanceId: session.appearanceId,
      language: "es",
      expiresAt: session.expiresAt,
      test: false,
    };
    expect(await authenticate({ token: session.token }, db)).toEqual(info);
    expect(await authenticate({ token: session.token, appearanceId: session.appearanceId, botId: session.botId }, db)).toEqual(info);
  });

  it("returns null for an unknown token", async () => {
    expect(await authenticate({ token: randomBytes(32).toString("base64url") }, db)).toBeNull();
  });

  it("returns null for an expired token", async () => {
    const session = await open();
    await db
      .update(cnvConversations)
      .set({ createdAt: sql`now() - interval '25 hours'`, expiresAt: sql`now() - interval '1 second'` })
      .where(eq(cnvConversations.id, session.conversationId));
    expect(await authenticate({ token: session.token }, db)).toBeNull();
  });

  it("returns null for a token of another appearance or another bot", async () => {
    const session = await open();
    expect(await authenticate({ token: session.token, appearanceId: "app_other" }, db)).toBeNull();
    expect(await authenticate({ token: session.token, botId: "bot_other" }, db)).toBeNull();
    expect(await authenticate({ token: session.token, appearanceId: session.appearanceId, botId: "bot_other" }, db)).toBeNull();
  });

  it("returns null for a malformed token without querying the database", async () => {
    const session = await open();
    // Any query on this handle would throw.
    const noDb = {} as Db;
    for (const token of ["", "short", `${session.token}x`, `${session.token.slice(0, 42)}=`, `${session.token.slice(0, 42)}+`]) {
      expect(await authenticate({ token }, noDb)).toBeNull();
    }
    expect(await authenticate({ token: 42 } as never, noDb)).toBeNull();
  });
});

describe("messages", () => {
  it("commits the visitor's message, trimmed, as soon as it is appended", async () => {
    const session = await open();
    const stored = await appendVisitorMessage({ conversationId: session.conversationId, text: "  ¿Abrís el domingo?  " }, db);

    const rows = await observer.select().from(cnvMessages).where(eq(cnvMessages.conversationId, session.conversationId));
    expect(rows).toEqual([
      { id: stored.messageId, conversationId: session.conversationId, role: "user", text: "¿Abrís el domingo?", complete: true, at: stored.at, ref: null, feedback: null, feedbackAt: null, sendId: null, sendAttempt: null },
    ]);
    expect((await conversationRow(session.conversationId))?.lastMessageAt).toEqual(stored.at);
  });

  it("stores nothing for an invalid visitor message", async () => {
    const session = await open();
    for (const text of ["   ", "x".repeat(2001)]) {
      await expect(appendVisitorMessage({ conversationId: session.conversationId, text }, db)).rejects.toThrow(InvalidMessageError);
    }
    expect(await messageRows(session.conversationId)).toEqual([]);
  });

  it("keeps visitor and assistant messages in the order they were appended", async () => {
    const session = await open();
    const { conversationId } = session;
    await appendVisitorMessage({ conversationId, text: "Hola" }, db);
    const answer = await appendAssistantMessage({ conversationId, text: "¡Hola! ¿En qué te ayudo?", complete: true }, db);
    await appendVisitorMessage({ conversationId, text: "Horarios" }, db);
    await appendAssistantMessage({ conversationId, text: "Abrimos de", complete: false }, db);

    expect((await messageRows(conversationId)).map(({ role, text, complete }) => ({ role, text, complete }))).toEqual([
      { role: "user", text: "Hola", complete: true },
      { role: "assistant", text: "¡Hola! ¿En qué te ayudo?", complete: true },
      { role: "user", text: "Horarios", complete: true },
      { role: "assistant", text: "Abrimos de", complete: false },
    ]);
    expect((await conversationRow(conversationId))?.lastMessageAt?.getTime()).toBeGreaterThanOrEqual(answer?.at.getTime() ?? Infinity);
  });

  it("never moves last_message_at back", async () => {
    const { conversationId } = await open();
    const [{ ahead } = { ahead: new Date(0) }] = await db
      .update(cnvConversations)
      .set({ lastMessageAt: sql`now() + interval '1 hour'` })
      .where(eq(cnvConversations.id, conversationId))
      .returning({ ahead: cnvConversations.lastMessageAt });
    await appendVisitorMessage({ conversationId, text: "Hola" }, db);
    await appendAssistantMessage({ conversationId, text: "Hola", complete: true }, db);
    expect((await conversationRow(conversationId))?.lastMessageAt).toEqual(ahead);
  });

  it("stores an answer with NUL characters without them", async () => {
    const { conversationId } = await open();
    await appendAssistantMessage({ conversationId, text: "Abrimos\u0000 a las 9", complete: true }, db);
    expect((await messageRows(conversationId)).map(({ text, complete }) => ({ text, complete }))).toEqual([
      { text: "Abrimos a las 9", complete: true },
    ]);
  });

  it("fails with an error that carries a code and no personal data", async () => {
    const text = "Soy Ana García, mi teléfono es 600123123";
    const error: unknown = await appendVisitorMessage({ conversationId: randomUUID(), text }, db).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConversationsStoreError);
    // 23503: foreign_key_violation, the conversation does not exist.
    expect(error).toMatchObject({ code: "23503" });
    expect(Object.hasOwn(error as object, "cause")).toBe(false);
    const own = Object.getOwnPropertyNames(error).map((key) => String((error as Record<string, unknown>)[key]));
    for (const value of own) {
      expect(value).not.toContain("Ana");
      expect(value).not.toContain("600123123");
    }
  });

  it("stores no row for an empty answer", async () => {
    const session = await open();
    expect(await appendAssistantMessage({ conversationId: session.conversationId, text: "", complete: false }, db)).toBeNull();
    expect(await messageRows(session.conversationId)).toEqual([]);
  });

  it("stores a long answer whole and complete, in the application and in the database (CNV-D3)", async () => {
    const session = await open();
    await appendAssistantMessage({ conversationId: session.conversationId, text: "x".repeat(120_000), complete: true }, db);
    const [row] = await messageRows(session.conversationId);
    expect(row?.text).toBe("x".repeat(120_000));
    expect(row?.complete).toBe(true);
    // The visitor's own message keeps its limit.
    expect(
      await sqlState(db.insert(cnvMessages).values({ conversationId: session.conversationId, role: "user", text: "x".repeat(2001) })),
    ).toBe("23514");
  });
});

describe("sends (CNV-D21)", () => {
  const sendId = "0123456789abcdef0123456789abcdef";
  const write = (conversationId: string, text: string, complete: boolean) => appendAssistantMessage({ conversationId, sendId, text, complete }, db);

  it("accepts each attempt once, however many ask for it at the same time, and only forward", async () => {
    const { conversationId } = await open();
    const accept = (attempt: number) => acceptSend({ conversationId, sendId, attempt, text: " Hola " }, db);
    const wins = async (attempt: number) => (await Promise.all(Array.from({ length: 6 }, () => accept(attempt)))).filter(Boolean).length;
    expect([await wins(1), await wins(2), await wins(1)]).toEqual([1, 1, 0]);
    expect((await messageRows(conversationId)).map(({ role, text, sendAttempt }) => ({ role, text, sendAttempt }))).toEqual([{ role: "user", text: "Hola", sendAttempt: 2 }]);
    expect(await sendState({ conversationId, sendId }, db)).toEqual({ text: "Hola", attempt: 2, answer: null, superseded: false });
    expect(await sendState({ conversationId: (await open()).conversationId, sendId }, db)).toBeNull();
  });

  it("keeps the whole answer of a send whichever of two writes comes first, and the last of two incomplete ones", async () => {
    for (const order of [["whole", "cut"], ["cut", "whole"], ["both"]]) {
      const { conversationId } = await open();
      await acceptSend({ conversationId, sendId, attempt: 1, text: "Hola" }, db);
      if (order[0] === "both") await Promise.all([write(conversationId, "whole", true), write(conversationId, "cut", false)]);
      else for (const text of order) await write(conversationId, text, text === "whole");
      expect((await messageRows(conversationId)).slice(1).map(({ text, complete }) => [text, complete])).toEqual([["whole", true]]);
      expect(await write(conversationId, "late", true)).toBeNull();
      expect((await sendState({ conversationId, sendId }, db))?.answer?.text).toBe("whole");
    }
    const { conversationId } = await open();
    await write(conversationId, "first", false);
    await write(conversationId, "second", false);
    expect((await messageRows(conversationId)).map(({ text }) => text)).toEqual(["second"]);
  });

  it("takes back a contact notice marked since the question, not one from before it", async () => {
    const { conversationId } = await open();
    await markContactNotice(conversationId, db);
    const shown = await contactNoticeShown(conversationId, db);
    await acceptSend({ conversationId, sendId, attempt: 1, text: "Hola" }, db);
    await acceptSend({ conversationId, sendId, attempt: 2, text: "Hola" }, db);
    expect(await contactNoticeShown(conversationId, db)).toEqual(shown);
    await db.update(cnvConversations).set({ contactNoticeAt: sql`now()` }).where(eq(cnvConversations.id, conversationId));
    await acceptSend({ conversationId, sendId, attempt: 3, text: "Hola" }, db);
    expect(await contactNoticeShown(conversationId, db)).toBeNull();
  });

  it("puts the question in the history when its incomplete answer fills the bounds alone, and only then", async () => {
    const { conversationId } = await open();
    await acceptSend({ conversationId, sendId, attempt: 2, text: "Hola" }, db);
    await appendAssistantMessage({ conversationId, sendId, text: "z".repeat(100), complete: false }, db);
    const bounded = async () => (await history({ conversationId, maxChars: 50 }, db)).map((message) => [message.role, message.sendId, message.attempt]);
    expect(await bounded()).toEqual([
      ["user", sendId, 2],
      ["assistant", sendId, null],
    ]);
    await appendAssistantMessage({ conversationId, sendId, text: "z".repeat(100), complete: true }, db);
    expect(await bounded()).toEqual([["assistant", sendId, null]]);
  });

  it("refuses in the database a malformed id, an attempt outside the question and a question without its attempt", async () => {
    const { conversationId } = await open();
    const insert = (values: Partial<typeof cnvMessages.$inferInsert>) => sqlState(db.insert(cnvMessages).values({ conversationId, role: "user", text: "Hola", ...values }));
    expect(await insert({ sendId: "nope", sendAttempt: 1 })).toBe("23514");
    expect(await insert({ sendId, sendAttempt: 0 })).toBe("23514");
    expect(await insert({ sendId })).toBe("23514");
    expect(await insert({ sendAttempt: 1 })).toBe("23514");
    expect(await insert({ role: "assistant", sendId, sendAttempt: 1 })).toBe("23514");
    expect(await insert({ sendId, sendAttempt: 1 })).toBe("ok");
    expect(await insert({ sendId, sendAttempt: 2 })).toBe("23505");
  });
});

describe("conversationMessages", () => {
  it("gives every message of a long conversation, oldest first, however many and however long within the fuse (AGT-D4)", async () => {
    const conversationId = await seeded(60);
    const all = await conversationMessages({ conversationId }, db);
    expect(all).toHaveLength(60);
    expect(texts(all).slice(0, 3)).toEqual(["m00", "a01", "m02"]);
    expect(texts(all).at(-1)).toBe("a59");
    expect(all[0]).toMatchObject({ role: "user", complete: true });
    expect(all[0]?.at).toBeInstanceOf(Date);
  });

  it("gives only the newest messages, still oldest first, when a window is asked for, and all of them when it is larger", async () => {
    const conversationId = await seeded(6);
    expect(texts(await conversationMessages({ conversationId, last: 4 }, db))).toEqual(["m02", "a03", "m04", "a05"]);
    expect(texts(await conversationMessages({ conversationId, last: 100 }, db))).toHaveLength(6);
  });

  it("does not open a window with an assistant message, so the model reads the conversation from a visitor message", async () => {
    const conversationId = await seeded(6);
    expect(texts(await conversationMessages({ conversationId, last: 3 }, db))).toEqual(["m04", "a05"]);
    expect(texts(await conversationMessages({ conversationId, last: 5 }, db))).toEqual(["m02", "a03", "m04", "a05"]);
    expect(texts(await conversationMessages({ conversationId, last: 1 }, db))).toEqual(["a05"]);
  });

  it("drops the oldest messages beyond the memory fuse and keeps the newest", async () => {
    const { conversationId } = await open();
    const big = "x".repeat(1_500_000);
    await appendVisitorMessage({ conversationId, text: "first" }, db);
    await appendAssistantMessage({ conversationId, text: big, complete: true }, db);
    await appendVisitorMessage({ conversationId, text: "second" }, db);
    await appendAssistantMessage({ conversationId, text: big, complete: true }, db);
    await appendVisitorMessage({ conversationId, text: "third" }, db);

    const kept = await conversationMessages({ conversationId }, db);

    expect(kept.map(({ text }) => text.slice(0, 6))).toEqual(["second", "xxxxxx", "third"]);
  });

  it("refuses a window that is not a whole number of at least 1, and answers nothing for an unknown conversation", async () => {
    const conversationId = await seeded(2);
    for (const last of [0, -1, 1.5]) await expect(conversationMessages({ conversationId, last }, db)).rejects.toThrow(InvalidRecordError);
    expect(await conversationMessages({ conversationId: randomUUID() }, db)).toEqual([]);
  });
});

describe("history", () => {

  it("returns the whole short conversation, oldest first, with dates", async () => {
    const conversationId = await seeded(4);
    const messages = await history({ conversationId }, db);
    expect(texts(messages)).toEqual(["m00", "a01", "m02", "a03"]);
    expect(messages[0]).toMatchObject({ role: "user", complete: true });
    expect(messages[0]?.at).toBeInstanceOf(Date);
  });

  it("returns the most recent messages within the message bound", async () => {
    const conversationId = await seeded(6);
    expect(texts(await history({ conversationId, maxMessages: 3 }, db))).toEqual(["a03", "m04", "a05"]);
  });

  it("returns the most recent messages within the character bound", async () => {
    const conversationId = await seeded(6);
    expect(texts(await history({ conversationId, maxChars: 25 }, db))).toEqual(["m04", "a05"]);
    expect(texts(await history({ conversationId, maxChars: 30 }, db))).toEqual(["a03", "m04", "a05"]);
    expect(texts(await history({ conversationId, maxMessages: 2, maxChars: 30 }, db))).toEqual(["m04", "a05"]);
  });

  it("counts characters as code points", async () => {
    const { conversationId } = await open();
    // Five emoji: 5 code points, 10 UTF-16 code units, 20 UTF-8 bytes.
    for (const label of ["1", "2", "3"]) await appendVisitorMessage({ conversationId, text: `${label}😀😀😀😀` }, db);
    expect(texts(await history({ conversationId, maxChars: 10 }, db)).map((text) => text[0])).toEqual(["2", "3"]);
    expect(await history({ conversationId, maxChars: 15 }, db)).toHaveLength(3);
  });

  it("always returns the newest message, even over the character bound", async () => {
    const conversationId = await seeded(4);
    await appendAssistantMessage({ conversationId, text: "z".repeat(100), complete: true }, db);
    expect((await history({ conversationId, maxChars: 50 }, db)).map(({ text }) => text)).toEqual(["z".repeat(100)]);
    expect(await history({ conversationId: (await open()).conversationId }, db)).toEqual([]);
  });

  it("defaults to the 40 most recent messages", async () => {
    const conversationId = await seeded(45);
    const messages = await history({ conversationId }, db);
    expect(messages).toHaveLength(40);
    expect(texts(messages).at(0)).toBe("a05");
    expect(texts(messages).at(-1)).toBe("m44");
  });

  it("does not mix conversations", async () => {
    const one = await seeded(2);
    await seeded(2);
    expect(await history({ conversationId: one }, db)).toHaveLength(2);
  });

  it.each([
    ["more than 100 messages", { maxMessages: 101 }],
    ["more than 100000 characters", { maxChars: 100_001 }],
    ["no messages", { maxMessages: 0 }],
  ])("rejects a bound of %s", async (_, bounds) => {
    await expect(history({ conversationId: randomUUID(), ...bounds }, db)).rejects.toThrow(InvalidRecordError);
  });
});

describe("tables", () => {
  it("deletes a conversation's messages with it", async () => {
    const { conversationId } = await open();
    await appendVisitorMessage({ conversationId, text: "Hola" }, db);
    await appendAssistantMessage({ conversationId, text: "Hola", complete: true }, db);
    await db.delete(cnvConversations).where(eq(cnvConversations.id, conversationId));
    expect(await messageRows(conversationId)).toEqual([]);
  });

  it("rejects empty messages, visitor messages over 2000 characters and sessions that expire before they start", async () => {
    const { conversationId } = await open();
    const message = (role: "user" | "assistant", text: string) => db.insert(cnvMessages).values({ conversationId, role, text });
    expect(await sqlState(message("assistant", ""))).toBe("23514");
    expect(await sqlState(message("user", "x".repeat(2001)))).toBe("23514");
    expect(await sqlState(message("assistant", "x".repeat(2001)))).toBe("ok");
    expect(
      await sqlState(db.update(cnvConversations).set({ expiresAt: sql`created_at` }).where(eq(cnvConversations.id, conversationId))),
    ).toBe("23514");
  });

  it("refuses a conversation or bot settings of a client that does not exist, and deleting a client that has conversations", async () => {
    // 23503: foreign_key_violation.
    expect(await sqlState(openSession({ clientId: randomUUID(), botId: "bot_x", appearanceId: "app_x", language: "es" }, db))).toBe("23503");
    expect(await sqlState(db.insert(cnvBotSettings).values({ botId: "bot_orphan", clientId: randomUUID() }))).toBe("23503");
    const { clientId } = await open();
    // 23001: restrict_violation, the key is ON DELETE RESTRICT.
    expect(await sqlState(db.execute(sql`delete from cli_clients where id = ${clientId}`))).toBe("23001");
  });

  it("defaults a bot's retention to 12 months and bounds it to 1 to 120", async () => {
    const clientId = await newClient();
    const [row] = await db.insert(cnvBotSettings).values({ botId: `bot_r${seq}`, clientId }).returning();
    expect(row?.retentionMonths).toBe(12);
    expect(await sqlState(db.insert(cnvBotSettings).values({ botId: `bot_r${seq}_0`, clientId, retentionMonths: 0 }))).toBe("23514");
    expect(await sqlState(db.insert(cnvBotSettings).values({ botId: `bot_r${seq}_121`, clientId, retentionMonths: 121 }))).toBe("23514");
  });
});