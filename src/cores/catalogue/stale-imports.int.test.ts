import { randomUUID } from "node:crypto";

import { sql, type SQL } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { closeDb, createDb, getDb, runMigrations } from "@/platform/db";
import { ConflictError, type Scope } from "@/platform/domain";

import { applyImport, getImport, previewImport, purgeStaleImports, purgeStaleImportsJob } from ".";
import { lockBot } from "./internal/store";

const url = inject("testDatabaseUrl");
const other = createDb(url, { max: 1 });
const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(url));
afterAll(async () => {
  await other.$client.end({ timeout: 5 });
  await closeDb();
});
beforeEach(async () => {
  await getDb().execute(sql`delete from cat_imports`);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

async function prepared(expiresAt?: SQL) {
  const clientId = (await createClient(admin, { name: `Sweep ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const preview = await previewImport(admin, { botId, file: { name: "c.csv", bytes: new TextEncoder().encode("ref,name\nA1,Chair\n") } });
  if (expiresAt) await expire(botId, expiresAt);
  return { botId, preview };
}

const expire = (botId: string, at: SQL = sql`now() - interval '1 second'`) => getDb().execute(sql`update cat_imports set expires_at = ${at} where bot_id = ${botId}`);
const left = async () => (await getDb().execute<{ bot_id: string }>(sql`select bot_id from cat_imports order by bot_id`)).map((row) => row.bot_id);
const apply = ({ botId, preview }: Awaited<ReturnType<typeof prepared>>) =>
  applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: false });

describe("purgeStaleImports", () => {
  it("is an hourly job, at minute 45 UTC", () => {
    expect(purgeStaleImportsJob).toMatchObject({ name: "catalogue.purge-stale-imports", options: { cron: "45 * * * *" } });
  });

  it("deletes the prepared imports whose hour has passed, and keeps the live ones and the applied ones", async () => {
    const expired = await prepared(sql`now() - interval '1 second'`);
    const live = await prepared(sql`now() + interval '1 minute'`);
    const applied = await prepared();
    await apply(applied);
    await expire(applied.botId);

    expect(await purgeStaleImports()).toEqual({ deleted: 1 });
    expect(await left()).toEqual([live.botId, applied.botId].toSorted());
    // To the panel a swept import is an expired one: not found when read, import_expired when applied.
    expect(await getImport(admin, { botId: expired.botId, importId: expired.preview.importId })).toBeNull();
    await expect(apply(expired)).rejects.toEqual(new ConflictError("import_expired"));
    // The applied one still shows its result instead of saying that nothing was applied.
    expect(await getImport(admin, { botId: applied.botId, importId: applied.preview.importId })).toMatchObject({ status: "applied", stale: null });
  });

  it("skips, without waiting, a bot whose import is being worked on or whose row is held", async () => {
    const working = await prepared(sql`now() - interval '1 second'`);
    const held = await prepared(sql`now() - interval '1 second'`);
    const free = await prepared(sql`now() - interval '1 second'`);

    await other.transaction(async (tx) => {
      // What preview, review and apply hold while they work; they lock the row only at their last write.
      // The id as a caller may type it: the lock is the bot's whatever the case.
      await lockBot(tx, working.botId.toUpperCase());
      await tx.execute(sql`select 1 from cat_imports where bot_id = ${held.botId} for update`);
      expect(await purgeStaleImports()).toEqual({ deleted: 1 });
    });
    expect(await left()).toEqual([working.botId, held.botId].toSorted());
    expect(await left()).not.toContain(free.botId);

    expect(await purgeStaleImports()).toEqual({ deleted: 2 });
  });

  it("runs twice at once without errors, deleting each row once", async () => {
    for (let n = 0; n < 5; n++) await prepared(sql`now() - interval '1 second'`);
    const [first, second] = await Promise.all([purgeStaleImports(), purgeStaleImports()]);
    expect(first.deleted + second.deleted).toBe(5);
    expect(await left()).toEqual([]);
  });
});
