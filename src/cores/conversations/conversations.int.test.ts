import { createHash, randomBytes, randomUUID } from "node:crypto";

import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createDb, type Db } from "@/platform/db/client";
import { safeErrorCode } from "@/platform/db/errors";
import { runMigrations } from "@/platform/db/migrate";
import { InvalidRecordError } from "@/platform/events";

import {
  appendAssistantMessage,
  appendVisitorMessage,
  authenticate,
  history,
  InvalidMessageError,
  openSession,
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
async function open(overrides: { appearanceId?: string; botId?: string } = {}) {
  seq += 1;
  const ids = { clientId: `cli_${seq}`, botId: overrides.botId ?? `bot_${seq}`, appearanceId: overrides.appearanceId ?? `app_${seq}` };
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
  ])("rejects %s", async (_, change) => {
    await expect(openSession({ clientId: "cli_x", botId: "bot_x", appearanceId: "app_x", language: "es", ...change }, db)).rejects.toThrow(
      InvalidRecordError,
    );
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
    };
    expect(await authenticate({ token: session.token }, db)).toEqual(info);
    expect(await authenticate({ token: session.token, appearanceId: session.appearanceId, botId: session.botId }, db)).toEqual(info);
  });

  it("returns null for an unknown token", async () => {
    expect(await authenticate({ token: randomBytes(32).toString("base64url") }, db)).toBeNull();
  });

  it("returns null for an expired token", async () => {
    const session = await open();
    await db.update(cnvConversations).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(cnvConversations.id, session.conversationId));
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
    expect(rows).toEqual([{ id: stored.messageId, conversationId: session.conversationId, role: "user", text: "¿Abrís el domingo?", complete: true, at: stored.at }]);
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

  it("stores no row for an empty answer", async () => {
    const session = await open();
    expect(await appendAssistantMessage({ conversationId: session.conversationId, text: "", complete: false }, db)).toBeNull();
    expect(await messageRows(session.conversationId)).toEqual([]);
  });

  it("truncates an answer over 50000 characters and stores it as incomplete", async () => {
    const session = await open();
    await appendAssistantMessage({ conversationId: session.conversationId, text: "x".repeat(60_000), complete: true }, db);
    const [row] = await messageRows(session.conversationId);
    expect(row?.text).toBe("x".repeat(50_000));
    expect(row?.complete).toBe(false);
  });

  it("is bounded by the database too", async () => {
    const session = await open();
    // 23514: check_violation.
    expect(
      await sqlState(db.insert(cnvMessages).values({ conversationId: session.conversationId, role: "assistant", text: "x".repeat(50_001) })),
    ).toBe("23514");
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

  it("defaults a bot's retention to 12 months and bounds it to 1 to 120", async () => {
    const [row] = await db.insert(cnvBotSettings).values({ botId: `bot_r${seq}`, clientId: "cli_r" }).returning();
    expect(row?.retentionMonths).toBe(12);
    expect(await sqlState(db.insert(cnvBotSettings).values({ botId: `bot_r${seq}_0`, clientId: "cli_r", retentionMonths: 0 }))).toBe("23514");
    expect(await sqlState(db.insert(cnvBotSettings).values({ botId: `bot_r${seq}_121`, clientId: "cli_r", retentionMonths: 121 }))).toBe("23514");
  });
});