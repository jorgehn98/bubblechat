import { randomUUID } from "node:crypto";

import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import { purgeExpired, retentionFor, retentionImpact, setRetention } from "./index";
import { cnvConversations, cnvMessages, cnvToolCalls } from "./schema";

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 2 });
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

// The purge is global: every test starts without expired rows left by other files or other tests, so its counts are only its own.
const flush = async () => {
  while ((await purgeExpired({ limit: 500 })).deleted > 0);
};
beforeAll(async () => {
  await runMigrations(url);
});
beforeEach(flush);
afterAll(async () => {
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

async function newBot(): Promise<{ clientId: string; botId: string }> {
  const clientId = (await createClient(admin, { name: `Retention ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  return { clientId, botId };
}

/** How long before now; a negative part makes it younger (months 3, minutes -1 is a minute short of three months). */
interface Age {
  months?: number;
  days?: number;
  hours?: number;
  minutes?: number;
}
const before = ({ months = 0, days = 0, hours = 0, minutes = 0 }: Age) =>
  sql`now() - make_interval(months => ${months}, days => ${days}, hours => ${hours}, mins => ${minutes})`;

/**
 * A conversation opened `openedAgo` ago whose last message came `lastAgo` ago, or a session that never
 * got a message when `lastAgo` is null. The token lasts 24 hours from the opening. Messages and one tool
 * call hang from it, to see the cascade.
 */
async function conversation(clientId: string, botId: string, { openedAgo, lastAgo }: { openedAgo: Age; lastAgo: Age | null }): Promise<string> {
  const rows = await db.execute<{ id: string }>(sql`
    insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, created_at, expires_at, last_message_at)
    values (${clientId}, ${botId}, 'app_retention', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es',
      ${before(openedAgo)}, ${before(openedAgo)} + interval '24 hours', ${lastAgo === null ? sql`null` : before(lastAgo)})
    returning id`);
  const id = (rows[0] as { id: string }).id;
  if (lastAgo !== null) {
    await db.execute(sql`insert into cnv_messages (conversation_id, role, text) values (${id}, 'user', 'hola'), (${id}, 'assistant', 'hola')`);
    await db.execute(sql`insert into cnv_tool_calls (conversation_id, turn_id, name, status, duration_ms) values (${id}, ${randomUUID()}, 'search_knowledge', 'ok', 5)`);
  }
  return id;
}

/** A conversation whose opening and last message are both `age` ago. */
const aged = (bot: { clientId: string; botId: string }, age: Age) => conversation(bot.clientId, bot.botId, { openedAgo: age, lastAgo: age });

/** The ids of `candidates` that still exist, in the same order. */
async function remaining(candidates: string[]): Promise<string[]> {
  const rows = await db.select({ id: cnvConversations.id }).from(cnvConversations).where(inArray(cnvConversations.id, candidates));
  return candidates.filter((id) => rows.some((row) => row.id === id));
}

const children = async (table: typeof cnvMessages | typeof cnvToolCalls, ids: string[]) =>
  (await db.select({ id: table.id }).from(table).where(inArray(table.conversationId, ids))).length;

describe("setRetention and retentionFor", () => {
  it("gives 12 months by default, stores the new period, and audits the field name only once per change", async () => {
    const { clientId, botId } = await newBot();
    expect(await retentionFor(admin, botId)).toBe(12);

    await setRetention(admin, botId, 6);
    expect(await retentionFor(admin, botId)).toBe(6);
    await setRetention(admin, botId, 6);
    await setRetention(admin, botId, 120);
    expect(await retentionFor(admin, botId)).toBe(120);

    const entries = (await auditFor({ type: "bot", id: botId }, { limit: 10 })).items.filter((entry) => entry.change.action === "conversations.set_retention");
    expect(entries.map((entry) => [entry.subject.clientId, entry.change.fields, entry.actor.id])).toEqual([
      [clientId, ["retentionMonths"], admin.userId],
      [clientId, ["retentionMonths"], admin.userId],
    ]);
    const [row] = await db.execute<{ client_id: string }>(sql`select client_id from cnv_bot_settings where bot_id = ${botId}`);
    expect(row?.client_id).toBe(clientId);
  });

  it("refuses periods outside 1 to 120, a client scope, and a bot that does not exist", async () => {
    const { clientId, botId } = await newBot();
    for (const months of [0, 121, 1.5, -1, Number.NaN]) {
      expect(await setRetention(admin, botId, months).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    }
    expect(await retentionFor(admin, botId)).toBe(12);

    const as = asClient(clientId);
    for (const call of [() => setRetention(as, botId, 3), () => retentionFor(as, botId), () => retentionImpact(as, botId, 3)]) {
      expect(await call().catch((error: unknown) => error)).toBeInstanceOf(ForbiddenError);
    }
    for (const call of [() => setRetention(admin, randomUUID(), 3), () => retentionFor(admin, "not-an-id"), () => retentionImpact(admin, randomUUID(), 3)]) {
      expect(await call().catch((error: unknown) => error)).toBeInstanceOf(NotFoundError);
    }
    expect(await retentionFor(admin, botId)).toBe(12);
  });
});

describe("retentionImpact", () => {
  it("counts the bot's conversations older than the new period, and not other bots' nor empty sessions", async () => {
    const mine = await newBot();
    const other = await newBot();
    for (const months of [2, 5, 8]) await aged(mine, { months });
    await conversation(mine.clientId, mine.botId, { openedAgo: { months: 9 }, lastAgo: null });
    await aged(other, { months: 20 });

    expect(await retentionImpact(admin, mine.botId, 12)).toBe(0);
    expect(await retentionImpact(admin, mine.botId, 6)).toBe(1);
    expect(await retentionImpact(admin, mine.botId, 3)).toBe(2);
    expect(await retentionImpact(admin, mine.botId, 1)).toBe(3);
    expect(await retentionImpact(admin, other.botId, 12)).toBe(1);
    expect(await retentionImpact(admin, mine.botId, 0).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
  });

  it("counts from the last message, not from when the conversation opened", async () => {
    const { clientId, botId } = await newBot();
    await conversation(clientId, botId, { openedAgo: { months: 14 }, lastAgo: { months: 2 } });
    expect(await retentionImpact(admin, botId, 6)).toBe(0);
    expect(await retentionImpact(admin, botId, 1)).toBe(1);
  });
});

describe("purgeExpired", () => {
  it("deletes only what is past its own bot's period, a minute either side of the limit, with its messages and tool calls", async () => {
    const short = await newBot();
    const byDefault = await newBot();
    const long = await newBot();
    await setRetention(admin, short.botId, 3);
    await setRetention(admin, long.botId, 24);

    const expired: string[] = [];
    const kept: string[] = [];
    for (const [bot, months] of [[short, 3], [byDefault, 12], [long, 24]] as const) {
      expired.push(await aged(bot, { months, minutes: 1 }));
      kept.push(await aged(bot, { months, minutes: -1 }));
    }
    // The same age is expired for one bot and kept for another: 6 months old.
    expired.push(await aged(short, { months: 6 }));
    kept.push(await aged(byDefault, { months: 6 }), await aged(long, { months: 6 }));
    // Opened long ago but written to recently: the last message decides.
    kept.push(await conversation(short.clientId, short.botId, { openedAgo: { months: 20 }, lastAgo: { days: 1 } }));

    expect(await purgeExpired({ limit: 500 })).toEqual({ deleted: expired.length });
    expect(await remaining([...expired, ...kept])).toEqual(kept);
    expect(await children(cnvMessages, expired)).toBe(0);
    expect(await children(cnvToolCalls, expired)).toBe(0);
    expect(await children(cnvMessages, kept)).toBe(kept.length * 2);
    expect(await children(cnvToolCalls, kept)).toBe(kept.length);
    expect(await purgeExpired({ limit: 500 })).toEqual({ deleted: 0 });
  });

  it("deletes a session without messages only once its token expired more than a day ago", async () => {
    const bot = await newBot();
    // Opened 3 days ago: the token expired 2 days ago. Opened 49 hours ago: expired 25 hours ago.
    const old = [await conversation(bot.clientId, bot.botId, { openedAgo: { days: 3 }, lastAgo: null }), await conversation(bot.clientId, bot.botId, { openedAgo: { hours: 49 }, lastAgo: null })];
    // Opened 47 hours ago: expired 23 hours ago. Opened 25 hours ago, and just now: expired 1 hour ago, and still valid.
    const recent = [
      await conversation(bot.clientId, bot.botId, { openedAgo: { hours: 47 }, lastAgo: null }),
      await conversation(bot.clientId, bot.botId, { openedAgo: { hours: 25 }, lastAgo: null }),
      await conversation(bot.clientId, bot.botId, { openedAgo: {}, lastAgo: null }),
    ];
    // With a message, the conversation follows its retention, whatever its token says.
    const written = await conversation(bot.clientId, bot.botId, { openedAgo: { days: 3 }, lastAgo: { days: 3 } });

    expect(await purgeExpired({ limit: 500 })).toEqual({ deleted: 2 });
    expect(await remaining([...old, ...recent, written])).toEqual([...recent, written]);
  });

  it("deletes at most `limit` per call, so the caller loops until it gets less", async () => {
    const bot = await newBot();
    const ids = [];
    for (let index = 0; index < 5; index++) ids.push(await aged(bot, { months: 13 + index }));
    expect(await purgeExpired({ limit: 2 })).toEqual({ deleted: 2 });
    expect(await purgeExpired({ limit: 2 })).toEqual({ deleted: 2 });
    expect(await remaining(ids)).toHaveLength(1);
    expect(await purgeExpired({ limit: 2 })).toEqual({ deleted: 1 });
    expect(await remaining(ids)).toEqual([]);
  });

  it("refuses a batch outside 1 to 500", async () => {
    for (const limit of [0, 501, 1.5, Number.NaN]) {
      expect(await purgeExpired({ limit }).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    }
  });

  it("does not touch another client's conversations when a bot's period is lowered", async () => {
    const mine = await newBot();
    const other = await newBot();
    await setRetention(admin, mine.botId, 1);
    const own = await aged(mine, { months: 2 });
    const foreign = await aged(other, { months: 2 });
    expect(await purgeExpired({ limit: 500 })).toEqual({ deleted: 1 });
    expect(await remaining([own, foreign])).toEqual([foreign]);
  });

  it("runs each batch under a statement timeout of its own, which does not outlive the batch", async () => {
    const bot = await newBot();
    await aged(bot, { months: 13 });
    await db.execute(sql.raw("create table retention_timeout_probe (setting text)"));
    await db.execute(sql.raw(`create function retention_timeout_probe() returns trigger language plpgsql as $$ begin insert into retention_timeout_probe values (current_setting('statement_timeout')); return old; end $$`));
    await db.execute(sql.raw("create trigger retention_timeout_probe before delete on cnv_conversations for each row execute function retention_timeout_probe()"));
    try {
      expect(await purgeExpired({ limit: 500 })).toEqual({ deleted: 1 });
      expect((await db.execute<{ setting: string }>(sql.raw("select setting from retention_timeout_probe"))).map((row) => row.setting)).toEqual(["1min"]);
      expect((await db.execute<{ setting: string }>(sql.raw("select current_setting('statement_timeout') as setting")))[0]?.setting).toBe("0");
    } finally {
      await db.execute(sql.raw("drop trigger retention_timeout_probe on cnv_conversations"));
      await db.execute(sql.raw("drop function retention_timeout_probe()"));
      await db.execute(sql.raw("drop table retention_timeout_probe"));
    }
  });

});
