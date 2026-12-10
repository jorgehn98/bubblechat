import { randomUUID } from "node:crypto";

import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { closeDb, createDb, runMigrations } from "@/platform/db";
import { InvalidInputError } from "@/platform/domain";

import { forgetConversations, ModelsStoreError } from "./index";
import { mdlCalls } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

/** A settled call of a conversation, with a cost and tokens that must survive the release. */
async function call(conversationId: string | null, costUsd: string): Promise<string> {
  const [row] = await db
    .insert(mdlCalls)
    .values({
      turnId: randomUUID(),
      step: 0,
      clientId: "client-forget",
      botId: "bot-forget",
      conversationId,
      purpose: "chat",
      keyMode: "instance",
      modelRequested: "openai/gpt-5.5",
      modelUsed: "openai/gpt-5.5",
      inputTokens: 120,
      outputTokens: 30,
      costUsd,
      outcome: "completed",
      costState: "known",
    })
    .returning({ id: mdlCalls.id });
  return (row as { id: string }).id;
}

const read = async (ids: string[]) => (await db.select().from(mdlCalls).where(inArray(mdlCalls.id, ids))).toSorted((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));

describe("forgetConversations", () => {
  it("nulls the conversation pointer of those conversations' calls, keeps the cost, and leaves the others alone", async () => {
    const [gone, alsoGone, stays] = [randomUUID(), randomUUID(), randomUUID()];
    const rows = [await call(gone, "0.001500000000"), await call(gone, "0.002500000000"), await call(alsoGone, "0.010000000000"), await call(stays, "0.100000000000"), await call(null, "0.000100000000")];

    expect(await forgetConversations([gone, alsoGone])).toBe(3);

    const after = await read(rows);
    expect(after.map((row) => row.conversationId)).toEqual([null, null, null, stays, null]);
    expect(after.map((row) => row.costUsd)).toEqual(["0.001500000000", "0.002500000000", "0.010000000000", "0.100000000000", "0.000100000000"]);
    expect(after.every((row) => row.costState === "known" && row.inputTokens === 120 && row.outputTokens === 30 && row.botId === "bot-forget")).toBe(true);
  });

  it("is idempotent: asking again, or for conversations without calls, changes nothing", async () => {
    const id = randomUUID();
    const row = await call(id, "0.5");
    expect(await forgetConversations([id, randomUUID(), id])).toBe(1);
    expect(await forgetConversations([id])).toBe(0);
    expect(await forgetConversations([])).toBe(0);
    expect((await db.select({ conversationId: mdlCalls.conversationId }).from(mdlCalls).where(eq(mdlCalls.id, row)))[0]?.conversationId).toBeNull();
  });

  it("refuses a malformed id and more than 200 ids, releasing nothing", async () => {
    const id = randomUUID();
    const row = await call(id, "0.5");
    expect(await forgetConversations([id, "nope"]).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    expect(await forgetConversations(Array.from({ length: 201 }, () => randomUUID())).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    expect((await read([row]))[0]?.conversationId).toBe(id);
  });

  it("fails with a store error that carries its code and neither the ids nor the query", async () => {
    const id = randomUUID();
    await call(id, "0.5");
    await db.execute(sql.raw(`create function models_test_block_forget() returns trigger language plpgsql as $$ begin raise exception 'blocked'; end $$`));
    await db.execute(sql.raw(`create trigger models_test_block before update on mdl_calls for each row execute function models_test_block_forget()`));
    try {
      const error = await forgetConversations([id]).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ModelsStoreError);
      expect(error).toMatchObject({ code: "P0001", message: "Models store failed: P0001" });
      expect((error as Error).cause).toBeUndefined();
      expect(JSON.stringify(error)).not.toContain(id);
    } finally {
      await db.execute(sql.raw(`drop trigger models_test_block on mdl_calls`));
      await db.execute(sql.raw(`drop function models_test_block_forget()`));
    }
  });
});
