import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations } from "@/platform/db";
import { InvalidInputError } from "@/platform/domain";
import { listEvents } from "@/platform/events";

import { exportConversations, forgetConversations, purgeOrphans } from "./index";
import { analysisRow, newBot, newClient, newConversation, seedAnalysis } from "./internal/test-kit";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

async function analysed() {
  const clientId = await newClient(db);
  const botId = await newBot(db, clientId);
  const conversationId = await newConversation(db, { clientId, botId });
  await seedAnalysis(db, { conversationId, clientId, botId, summaryEs: `resumen ${conversationId}` });
  return { clientId, botId, conversationId };
}

describe("forgetConversations and exportConversations", () => {
  it("deletes the named analyses, failed runs included, and nothing else, and is idempotent", async () => {
    const [one, two, other] = [await analysed(), await analysed(), await analysed()];
    const failedId = randomUUID();
    await seedAnalysis(db, { conversationId: failedId, clientId: one.clientId, botId: one.botId, status: "failed" });

    expect(await forgetConversations([one.conversationId, two.conversationId.toUpperCase(), failedId, randomUUID()])).toBe(3);
    expect(await forgetConversations([one.conversationId, two.conversationId])).toBe(0);
    expect(await forgetConversations([])).toBe(0);
    expect(await analysisRow(db, one.conversationId)).toBeUndefined();
    expect(await analysisRow(db, failedId)).toBeUndefined();
    expect(await analysisRow(db, other.conversationId)).toBeDefined();
    await expect(forgetConversations(["nope"])).rejects.toThrow(InvalidInputError);
    await expect(forgetConversations(Array.from({ length: 201 }, () => randomUUID()))).rejects.toThrow(InvalidInputError);
  });

  it("exports everything the rows hold for the named conversations, failed runs included", async () => {
    const one = await analysed();
    const failedId = randomUUID();
    await seedAnalysis(db, { conversationId: failedId, clientId: one.clientId, botId: one.botId, status: "failed", runs: 2 });
    const exported = await exportConversations([one.conversationId, failedId, randomUUID()]);
    expect(exported.map((row) => row.conversationId).toSorted()).toEqual([one.conversationId, failedId].toSorted());
    expect(exported.find((row) => row.conversationId === one.conversationId)).toMatchObject({
      clientId: one.clientId,
      botId: one.botId,
      status: "done",
      summaryEs: `resumen ${one.conversationId}`,
      intent: "price",
      model: "vendor/model",
      runs: 1,
    });
    expect(exported.find((row) => row.conversationId === failedId)).toMatchObject({ status: "failed", errorCode: "http_500", runs: 2, summaryEs: null });
    expect(await exportConversations([])).toEqual([]);
  });
});

describe("purgeOrphans", () => {
  it("deletes the analyses whose conversation no longer exists, in batches, and keeps the rest", async () => {
    const live = await analysed();
    const gone = await analysed();
    await db.execute(sql`delete from cnv_conversations where id = ${gone.conversationId}`);
    // More than one batch of 500 whose conversations never existed.
    await db.execute(sql`
      insert into ana_analyses (conversation_id, client_id, bot_id, appearance_id, analyzed_until, status, error_code, model)
      select gen_random_uuid(), ${live.clientId}, 'bot_orphan', 'app_x', now(), 'failed', 'http_500', 'vendor/model' from generate_series(1, 1203)`);

    // At least ours: rows that other tests of this file left without a conversation go too.
    const result = await purgeOrphans();
    expect(result.deleted).toBeGreaterThanOrEqual(1204);
    expect(await db.execute(sql`select 1 from ana_analyses where bot_id = 'bot_orphan'`)).toHaveLength(0);
    expect(await analysisRow(db, gone.conversationId)).toBeUndefined();
    expect(await analysisRow(db, live.conversationId)).toBeDefined();
    const events = (await listEvents({ clientId: undefined, code: "analytics.orphans_purged", limit: 5 })).items;
    expect(events[0]?.data).toEqual({ deleted: result.deleted });
    // Nothing to do the next time, and no event for it.
    expect(await purgeOrphans()).toMatchObject({ deleted: 0 });
  });

  it("stops at its time budget and leaves the rest for the next run", async () => {
    const live = await analysed();
    await db.execute(sql`
      insert into ana_analyses (conversation_id, client_id, bot_id, appearance_id, analyzed_until, status, error_code, model)
      select gen_random_uuid(), ${live.clientId}, 'bot_orphan', 'app_x', now(), 'failed', 'http_500', 'vendor/model' from generate_series(1, 10)`);
    expect(await purgeOrphans({ budgetMs: 0 })).toEqual({ checked: 0, deleted: 0 });
    expect((await purgeOrphans()).deleted).toBe(10);
  });
});
