import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations } from "@/platform/db";
import { NotFoundError } from "@/platform/domain";
import { InvalidRecordError } from "@/platform/events/codes";

import { contactNoticeShown, countToolCalls, markContactNotice, openSession, recordToolCall } from "./index";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 4 });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

async function conversation(): Promise<string> {
  const clientId = randomUUID();
  await db.execute(sql`insert into cli_clients (id, name) values (${clientId}, ${`notice-${clientId}`})`);
  return (await openSession({ clientId, botId: "bot_notice", appearanceId: "app_notice", language: "es" }, db)).conversationId;
}

describe("the contact notice mark", () => {
  it("starts unset, and the first mark of a conversation is the only one that is first", async () => {
    const id = await conversation();
    expect(await contactNoticeShown(id, db)).toBeNull();

    expect(await markContactNotice(id, db)).toEqual({ firstTime: true });
    const shown = await contactNoticeShown(id, db);
    expect(shown).toBeInstanceOf(Date);

    expect(await markContactNotice(id, db)).toEqual({ firstTime: false });
    expect(await contactNoticeShown(id, db)).toEqual(shown);
  });

  it("gives `firstTime` to exactly one of many concurrent marks", async () => {
    const id = await conversation();
    const results = await Promise.all(Array.from({ length: 8 }, () => markContactNotice(id, db)));
    expect(results.filter((result) => result.firstTime)).toHaveLength(1);
  });

  it("keeps each conversation's mark apart", async () => {
    const [a, b] = [await conversation(), await conversation()];
    await markContactNotice(a, db);
    expect(await contactNoticeShown(b, db)).toBeNull();
    expect(await markContactNotice(b, db)).toEqual({ firstTime: true });
  });

  it("does not read a conversation that does not exist as one that already showed it", async () => {
    await expect(markContactNotice(randomUUID(), db)).rejects.toBeInstanceOf(NotFoundError);
    expect(await contactNoticeShown(randomUUID(), db)).toBeNull();
  });

  it("refuses a malformed id before the database", async () => {
    await expect(markContactNotice("not-a-uuid", db)).rejects.toBeInstanceOf(InvalidRecordError);
    await expect(contactNoticeShown("not-a-uuid", db)).rejects.toBeInstanceOf(InvalidRecordError);
  });
});

const record = (conversationId: string, name: string, status: "ok" | "error", resultCount?: number) =>
  recordToolCall(
    { conversationId, turnId: randomUUID(), name, status, durationMs: 1, ...(status === "error" ? { code: "tool_failed" } : {}), ...(resultCount === undefined ? {} : { resultCount }) },
    db,
  );

describe("countToolCalls", () => {
  it("counts the calls of one tool in one conversation, optionally by status and by having results", async () => {
    const [id, other] = [await conversation(), await conversation()];
    await record(id, "save_contact", "ok", 1);
    await record(id, "save_contact", "ok");
    await record(id, "save_contact", "error");
    await record(id, "begin_contact", "ok", 1);
    await record(other, "save_contact", "ok", 1);

    expect(await countToolCalls({ conversationId: id, name: "save_contact" }, db)).toBe(3);
    expect(await countToolCalls({ conversationId: id, name: "save_contact", status: "ok" }, db)).toBe(2);
    expect(await countToolCalls({ conversationId: id, name: "save_contact", status: "ok", withResults: true }, db)).toBe(1);
    expect(await countToolCalls({ conversationId: id, name: "search_catalogue" }, db)).toBe(0);
    expect(await countToolCalls({ conversationId: randomUUID(), name: "save_contact" }, db)).toBe(0);
  });

  it("refuses a malformed query", async () => {
    await expect(countToolCalls({ conversationId: "x", name: "save_contact" }, db)).rejects.toBeInstanceOf(InvalidRecordError);
    await expect(countToolCalls({ conversationId: randomUUID(), name: "Bad Name" }, db)).rejects.toBeInstanceOf(InvalidRecordError);
  });
});
